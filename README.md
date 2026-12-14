# 💥 爆煲九十九 (Bust 99) — Grok Build 部署手冊

> ⚠️ **【部署前必檢警告】**
> 推送到 `main` 分支前，請務必確認 `index.html` 入面嘅 `id="dev-download-bundle-btn"` 以及所有 `<!-- DEV-ONLY START -->` ... `<!-- DEV-ONLY END -->` 區塊已經**完全移除**，切勿將開發用下載按鈕暴露於正式版網站！
> （如你係直接解壓 `📦 下載部署包` 產生嘅 `bust-99-deploy-package.zip`，入面嘅 `index.html` 已經自動清除所有 `DEV-ONLY` 區塊。）

---

## 專案結構

本遊戲採用 **Mode C（單一 Cloudflare Worker + Static Assets + SQLite Durable Objects）** 架構，**切勿**為前端另開獨立 Cloudflare Pages 網站，前後端必須同源部署於 `https://bust-99.ymtwill.workers.dev/`：

```text
bust-99/
├── index.html      # 前端單檔（大螢幕主持端 + 手機玩家端 + 單機/AI 試玩模式）
├── worker.js       # Cloudflare Worker 入口 + Bust99Room Durable Object 原子狀態機
├── wrangler.toml   # Worker Static Assets ([assets]) + Durable Objects SQLite 設定
├── .assetsignore   # 排除後端程式碼與設定檔，避免暴露為公開靜態資源
└── README.md       # 本部署手冊
```

---

## Phase 1：建立獨立 GitHub Repository

1. 於 GitHub（帳號 `Takjai18`）建立新 Repository：`Takjai18/bust-99`（Public 或 Private 皆可）。
2. 將本資料夾所有檔案提交至 `main` 分支：

```bash
cd ~/Desktop/bust-99
# 檢查確認 DEV-ONLY 已移除（正式推送前應無任何輸出）
grep -n "DEV-ONLY\|dev-download-bundle-btn" index.html || echo "✅ Clean: No DEV-ONLY blocks"

git init
git add index.html worker.js wrangler.toml .assetsignore README.md
git commit -m "feat: initial release of Bust 99 (Mode C Worker + DO)"
git branch -M main
git remote add origin https://github.com/Takjai18/bust-99.git
git push -u origin main
```

---

## Phase 2：部署單一 Cloudflare Worker（Static Assets + Durable Objects）

> **重要**：Mode C 遊戲**只部署單一 Cloudflare Worker**，不要建立 Cloudflare Pages 專案。

### 方法 A：Cloudflare Dashboard（Git 整合）
1. 登入 Cloudflare Dashboard → **Workers & Pages** → **Create** → 選擇 **Workers**（不要選 Pages）→ **Import a repository**。
2. 選擇 `Takjai18/bust-99`，設定：
   - **Project / Worker name**：`bust-99`
   - **Deploy command**：`npx wrangler deploy`
3. 確認部署後網址為：`https://bust-99.ymtwill.workers.dev/`。

### 方法 B：本機 / Grok Build CLI 直接部署
```bash
npx wrangler login
npx wrangler deploy
```
部署完成後測試健康檢查端點：
```bash
curl https://bust-99.ymtwill.workers.dev/api/health
# 預期回傳：{"ok":true,"slug":"bust-99","time":...}
```

---

## Phase 3：同步加卡至 `kyc-joshua` 及 `kyc-daniel` 兩站 `#icebreaking`

請分別於 **`Takjai18/kyc-joshua`** 及 **`Takjai18/kyc-daniel`** 兩個網站嘅 `#icebreaking` 遊戲清單加入同一張遊戲卡片（沿用分類標籤 + `#E63E7A` 粉紅「開遊戲」按鈕）：

- **遊戲名稱**：`💥 爆煲九十九`
- **分類標籤**：`卡牌對戰` / `3-12人・手機連線`
- **簡介**：`經典啤牌破冰大戰！起手 3 張牌輪流疊加總分，善用 K(=99)、Q(±20)、J(±10)、6(反轉)、5(跳過) 陰爆下家，仲有「經典手動補牌」模式，唔記得抽牌就少張手牌！`
- **連結網址**：`https://bust-99.ymtwill.workers.dev/`
- **按鈕樣式**：背景 `#E63E7A`、白字 `開遊戲`、`target="_blank" rel="noopener noreferrer"`

範例卡片參考（請按兩個 repo 實際 HTML/JSON 資料結構對齊插入）：
```html
<article class="game-card">
  <span class="game-tag">卡牌對戰 · 3-12人</span>
  <h3>💥 爆煲九十九</h3>
  <p>起手 3 張牌輪流疊加總分，善用 K/Q/J/6/5 功能牌同「手動補牌」陰爆下家，超過 99 即刻爆煲！</p>
  <a href="https://bust-99.ymtwill.workers.dev/" target="_blank" rel="noopener noreferrer"
     style="background:#E63E7A;color:#FFFFFF;">開遊戲</a>
</article>
```

完成後推送兩個 repo，確認以下兩站均顯示新卡片並可正常跳轉：
- `https://kyc-joshua.pages.dev/#icebreaking`
- `https://kyc-daniel.pages.dev/#icebreaking`

---

## Phase 4：上線驗證清單 (Live Verification Checklist)

- [ ] `https://bust-99.ymtwill.workers.dev/` 正常載入，`View Page Source` 確認**完全沒有** `dev-download-bundle-btn` 或 `DEV-ONLY` 字眼。
- [ ] `https://bust-99.ymtwill.workers.dev/worker.js` 回傳 404（確認 `.assetsignore` 生效）。
- [ ] 大螢幕按「📡 開多人房間」後，右上角 `📱 QR Code` 顯示正確網址及 4 位房號。
- [ ] 用 2–3 部手機掃 QR Code 入房，大螢幕即時顯示玩家頭像與名稱，手機端只見到自己 3 張手牌（大螢幕不洩露手牌）。
- [ ] 驗證 5 款功能牌：`K`（變 99）、`Q`（+20/-20）、`J`（+10/-10）、`6`（反轉方向）、`5`（跳過下家）。
- [ ] 驗證「經典手動補牌（陰人版）」：上家出牌後如未喺下家出牌前按「抽牌」，手牌永久減少 1 張並彈出提示；手牌歸零輪到自己即爆煲。
- [ ] 驗證「自動補牌（新手友善版）」及「單局淘汰」/「3 條命計分制」切換正常。
- [ ] 驗證單機「🎮 單機試玩（AI 補位）」及「📱 輪流傳機」離線亦可流暢試玩。
- [ ] 驗證 `🛠️ 主持後台`（調命、調分、強制跳過、暫停計時、提早結算、重開大廳）及大螢幕 99 壓力計音效正常。
- [ ] 驗證 `kyc-joshua.pages.dev/#icebreaking` 與 `kyc-daniel.pages.dev/#icebreaking` 兩站卡片連結正常。
