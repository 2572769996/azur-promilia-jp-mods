'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {EventEmitter,once}=require('node:events');
const {install,startArgs,closeAfterStart}=require('../core/launcher/game-process');

function host(){
  const calls=[];
  const api={
    spawn(file,args,options){const child=new EventEmitter();child.pid=123;child.unref=()=>calls.push(['unref']);calls.push(['spawn',file,args,options]);queueMicrotask(()=>child.emit('spawn'));return child;},
    execFile(...args){calls.push(['original-execFile',...args]);return 'original';},
  };
  const shell={openPath(file){calls.push(['original-openPath',file]);return Promise.resolve('');}};
  return {api,shell,calls,hooks:install({childProcess:api,shell})};
}
const data={path:path.resolve('game-fixture'),name:'AzurPromiliaJP'};
const exe=path.join(data.path,'AzurPromiliaJP.exe');

test('preserves game arguments and supplies the expected launcher marker only when absent',()=>{
  const args=['-force-d3d11','value with spaces'];assert.deepEqual(startArgs(args),[...args,'-start=azurpromilia_launcher']);assert.equal(args.length,2);
  assert.deepEqual(startArgs(['-start=azurpromilia_launcher']),['-start=azurpromilia_launcher']);
  assert.deepEqual(startArgs(['-start=custom']),['-start=custom']);
});

test('only the requested game launch is detached; ordinary subprocesses are untouched',async()=>{
  const h=host();assert.equal(h.api.execFile(exe,[]),'original');
  const out=await h.hooks.run(data,async()=>{
    assert.equal(h.api.execFile('tasklist',[]),'original');
    const child=h.api.execFile(exe,['-force-d3d11'],{cwd:data.path,env:{TEST:'yes'}});await once(child,'spawn');return true;
  });
  assert.deepEqual(out,{result:true,started:true});
  const call=h.calls.find(x=>x[0]==='spawn');assert.equal(call[1],exe);assert.equal(call[3].detached,true);assert.equal(call[3].stdio,'ignore');assert.equal(call[3].shell,false);assert.deepEqual(call[3].env,{TEST:'yes'});assert(h.calls.some(c=>c[0]==='unref'));
});

test('the no-argument shell.openPath route also starts the game independently',async()=>{
  const h=host();const out=await h.hooks.run(data,async()=>{assert.equal(await h.shell.openPath(exe),'');return true;});
  assert.equal(out.started,true);assert.deepEqual(h.calls.find(c=>c[0]==='spawn')[2],['-start=azurpromilia_launcher']);
});

test('failed checks and unrelated executable requests do not arm a game launch',async()=>{
  const h=host();assert.deepEqual(await h.hooks.run(data,async()=>false),{result:false,started:false});
  assert.deepEqual(await h.hooks.run({...data,name:'other.exe'},async()=>h.api.execFile(exe,[])),{result:'original',started:false});
  await assert.rejects(h.hooks.run(data,async()=>{throw Error('official check failed');}),/official check/);
});

test('auto-close is opt-in, requires confirmed launch and a running game, and respects a later opt-out',()=>{
  let enabled=false,running=true,closed=0,pending=[];
  const opts={app:{quit(){closed++;}},enabled:()=>enabled,gameRunning:()=>running,schedule(fn){pending.push(fn);return{unref(){}};}};
  const success={result:true,started:true};assert.equal(closeAfterStart(success,opts),null);
  enabled=true;assert.equal(closeAfterStart({result:false,started:true},opts),null);assert.equal(closeAfterStart({result:true,started:false},opts),null);
  closeAfterStart(success,opts);enabled=false;pending.shift()();assert.equal(closed,0);
  enabled=true;closeAfterStart(success,opts);running=false;pending.shift()();assert.equal(closed,0);
  running=true;closeAfterStart(success,opts);pending.shift()();assert.equal(closed,1);
});

test('execFile callback overload is called once with empty output and the actual exit status',async()=>{
  const h=host();let called=0;
  await h.hooks.run(data,async()=>{
    const child=h.api.execFile(exe,[],{encoding:'buffer'},(err,out,stderr)=>{called++;assert.equal(err.code,9);assert(Buffer.isBuffer(out));assert.equal(out.length+stderr.length,0);});
    await once(child,'spawn');child.emit('close',9,null);child.emit('close',9,null);return false;
  });assert.equal(called,1);
});
