# Third-party notices

The English translation (`mods/localization/translations/en.csv`) is by
[aruraune](https://github.com/aruraune), who maintains it in this repository (it started from their
[ap-mixed-translation](https://github.com/aruraune/ap-mixed-translation)). It is not covered by this
repository's licence.

Parts of `core/formats` are ported from these MIT-licensed projects:

- `core/formats/unitycn-bundle.js` (UnityCN bundle cipher, bundle reader/writer) and
  `core/formats/yooasset-manifest.js` (YooAsset manifest layout) — from [ph1-st/ap-mod-launcher](https://github.com/ph1-st/ap-mod-launcher)
  (`src/ap_modding/unitycn.py`, `src/ap_modding/yoo_manifest.py`).
- `core/formats/static-text-config.js` (in-place edit of the interface label table) — approach from
  [torikushiii/AzurPromiliaEnglish](https://github.com/torikushiii/AzurPromiliaEnglish) (`patcher/bundles.py`).

File formats, keys and the string pool / table layouts were documented in aruraune's research
notes. No code from those notes is included.

The SerializedFile v22 and blob type-tree layouts used by `camera-fade-config.js` were checked
against [UnityPy](https://github.com/K0lb3/UnityPy) (`SerializedFile.py`, `TypeTreeNode.py`, MIT).
The small common-string offset map describes Unity's file format. The reader/writer here is
implemented for this prefab's embedded tree and does not bundle UnityPy or a Python runtime.

---

**ph1-st/ap-mod-launcher**

```
MIT License

Copyright (c) 2026 AP-Modding contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

**torikushiii/AzurPromiliaEnglish**

```
MIT License

Copyright (c) 2026 AP-English contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
