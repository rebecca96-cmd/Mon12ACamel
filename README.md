# 🐪 駱駝大賽（網頁版）

以 Flask 製作的駱駝大賽（Camel Up 變體）網頁版，1～4 人在同一台電腦輪流遊玩。

## 安裝
```bash
pip install -r requirements.txt
```

## 執行
```bash
python app.py
```
然後用瀏覽器開啟 http://127.0.0.1:5000

## 規則摘要
- 賽道 16 格，骰子 1～3 點，紅藍綠黃四隻駱駝，疊在上面的駱駝會被一起背著走。
- 每回合選一個動作：
  - **拿分段賭票**：每色 5 / 3 / 2 元；分段結束時押中第一名得票面金額，第二名 +1，其他 −1。
  - **擲骰**：拿一塊金字塔圖板，分段結束每塊 +1 元。
  - **押總冠軍／最後一名**：每色卡一張；終局時押中者依序得 8 / 5 / 3 / 1 元，押錯 −1。
- 起始 3 元，金錢最低為 0。四顆骰子都擲完即分段結束；有駱駝超過第 16 格遊戲結束，錢最多者獲勝。

## 檔案
- `app.py`：Flask 伺服器與 JSON API（`POST /api/new`、`GET /api/state`、`POST /api/action`）
- `game.py`：遊戲邏輯
- `templates/index.html`、`static/style.css`、`static/script.js`：前端
- `static/js/scene.js`、`static/vendor/three.module.js`：3D 賽道場景（three.js r160）。瀏覽器不支援 WebGL 時自動改用 2D 棋盤；畫面下方可切換視角或顯示 2D 棋盤
