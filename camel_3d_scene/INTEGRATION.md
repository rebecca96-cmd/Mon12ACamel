# 3D 場景整合說明（V2.0）

放入專案：
- static/js/scene.js
- static/vendor/three.module.js（three r160，已附）
- static/scene_demo.html（獨立預覽，不需後端）

預覽：在專案根目錄執行 `python -m http.server 8000 --directory static`，
開啟 http://127.0.0.1:8000/scene_demo.html

接入 main.js（失敗時自動退回 2D）：
```js
let scene = null;
try {
  scene = await import('./scene.js');
  if (!(await scene.initScene(document.getElementById('scene-container')))) scene = null;
} catch (e) { scene = null; }
// 每次 API 回傳 state 後：
if (scene) await scene.updateScene(state);   // 動畫播完才 resolve，可用來延後顯示結算
```
state 只需要 board（20 格，每格由下到上的顏色陣列）、ranking（第一名在前）、over。
視角：scene.setView('overview' | 'follow' | 'start' | 'finish' | 'top')。
