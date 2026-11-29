'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFile}=require('node:child_process');
const delay=(ms)=>new Promise(r=>setTimeout(r,ms));

test('a real detached process survives the launcher parent exiting',{timeout:20000},async(t)=>{
  const base=path.resolve(process.env.LUKMODS_TEST_TEMP||os.tmpdir());fs.mkdirSync(base,{recursive:true});
  const root=fs.mkdtempSync(path.join(base,'lukmods-survival-'));
  // A renamed copy of the trusted Node runtime plays the game executable. No
  // installed game, launcher, account or network service is started by the test.
  const game=path.join(root,'AzurPromiliaJP.exe');fs.copyFileSync(process.execPath,game);fs.chmodSync(game,0o755);
  const child=path.join(root,'child.cjs'),parent=path.join(root,'parent.cjs'),done=path.join(root,'survived.json');
  fs.writeFileSync(child,`const fs=require('fs');setTimeout(()=>{fs.writeFileSync(${JSON.stringify(done)},JSON.stringify({pid:process.pid,args:process.argv.slice(2)}));process.exit(0);},2000);`);
  fs.writeFileSync(parent,`const fs=require('fs'),cp=require('child_process'),{once}=require('events');
const hooks=require(${JSON.stringify(require.resolve('../core/launcher/game-process'))}).install({childProcess:cp,shell:{openPath(){throw Error('unused');}}});
(async()=>{const result=await hooks.run({path:${JSON.stringify(root)},name:'AzurPromiliaJP'},async()=>{const p=cp.execFile(${JSON.stringify(game)},[${JSON.stringify(child)}],{windowsHide:true});await once(p,'spawn');return true;});console.log(JSON.stringify(result));})().catch(e=>{console.error(e);process.exitCode=1;});`);
  let childFinished=false;
  t.after(async()=>{
    if(!childFinished)return; // failed helpers exit themselves; do not delete a running EXE
    await delay(150);
    const resolved=path.resolve(root);
    assert(resolved.startsWith(base+path.sep)&&path.basename(resolved).startsWith('lukmods-survival-'));
    fs.rmSync(resolved,{recursive:true,force:true});
  });
  const result=await new Promise((resolve,reject)=>execFile(process.execPath,[parent],{encoding:'utf8',windowsHide:true,timeout:10000},(err,stdout,stderr)=>err?reject(err):resolve({stdout,stderr})));
  assert.deepEqual(JSON.parse(result.stdout),{result:true,started:true});assert.equal(result.stderr,'');
  // execFile's callback proves the parent has closed. Its detached child must
  // still complete its later timer and persist a result.
  const deadline=Date.now()+8000;while(!fs.existsSync(done)&&Date.now()<deadline)await delay(50);
  assert(fs.existsSync(done),'the child did not survive its parent');
  const output=JSON.parse(fs.readFileSync(done));assert(output.pid>0);assert(output.args.includes('-start=azurpromilia_launcher'));
  childFinished=true;
});
