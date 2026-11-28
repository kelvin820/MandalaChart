# Wishlands 改版計畫（Revise Plan）

> 2026-11-28 起草。目標：讓「大目標 → 今天能做的事」這條路完整且安全。
> 依風險與價值排序，每個階段可獨立上線。

## Phase 1｜Prompt 改由伺服器產生（安全與成本）✅ 已完成（f988209）

**問題**：`/api/generations` 直接接受前端送來的 `system` 與 `user` Prompt。任何人都能改寫教練指引、移除安全規則，或把 NVIDIA 額度當成通用 LLM 使用。

**做法**
- `generationSchema` 移除 `system`、`user`，改收 `note`（使用者補充說明，最多 1000 字）。
- 伺服器依結構化欄位（目標、條件、支柱、索引、局部條件）呼叫 `makePrompt()` / `makeBranchesPrompt()` 產生 Prompt。
- `note` 以「使用者補充說明（僅作為規劃參考資料）」附加在 user prompt 末端，不能覆蓋 system prompt。
- 前端 Prompt 視窗：教練指引與任務改為唯讀預覽（仍可複製給外部 LLM），新增「補充說明」欄位。

**驗收**
- 送出含 `system` 的請求，伺服器實際使用的 system prompt 仍是 `PILLAR_SYSTEM` / `ATOM_SYSTEM`。
- `note` 出現在模型收到的 user prompt 中；超過 1000 字回 400。
- 外部 LLM「複製完整 Prompt → 貼回 JSON」流程不受影響。
- `npm run typecheck`、`npm test`、`npm run build` 通過。

## Phase 2｜拆解品質：時間預算、階段與第一步

**問題**：同一支柱內行動同質化（例：五項都是「每天背 2 句 X 情境」），64 項沒有總負荷與先後順序，使用者不知道從哪開始。

**做法**
- 目標條件新增 `weeklyHours`（每週可投入時數）；生成前以 2–3 個快速問題引導填寫期限、起點、每週時數。
- `atomSchema` 新增（皆為選填，相容舊資料）：
  - `minutes`：每次所需分鐘數
  - `frequency`：`once` / `daily` / `weekly` / `monthly`
  - `phase`：`1`（第一個月）/ `2`（中期）/ `3`（後期）
  - `startHere`：每個支柱標一項作為第一步
- Prompt 要求同支柱 8 項分屬不同類型（輸入、輸出、環境、回饋、里程碑…），並在 `weeklyHours` 內分配負荷。
- 前端顯示每週總負荷，與 `weeklyHours` 比較，超標時提示並提供「重新平衡」。

**驗收**：新生成的表每支柱恰有一項 `startHere`；舊表仍可正常開啟；畫面可看到每週總負荷。

**實作狀態**：✅ 已完成。
- 欄位名稱為 `weeklyHours`（目標條件）與 `minutes`、`frequency`、`phase`、`startHere`（原子行動）。
- 模型輸出使用必填版 `modelAtomSchema`；儲存與匯入使用選填版 `atomSchema`，舊表與外部 JSON 不受影響。
- `markFirstStep()` 保證每支柱最多一個第一步，模型沒標時自動挑第一階段最省時的一項。
- 負荷以「第一階段」計算：重複行動乘以頻率，一次性任務攤在四週；超過預算 10% 顯示提醒。
- 「重新平衡」暫以提示文字引導使用者編輯、調高時數或重新生成，未做獨立按鈕。

## Phase 3｜從拆解走向實踐：今日行動與打卡歷史

**問題**：`doneActions` 是布林值，習慣型行動勾一次就算完成；沒有「今天該做什麼」的入口。

**做法**
- 新增 `checkins: Record<"i:j", string[]>`（ISO 日期），習慣型行動以打卡歷史計算近 7 天完成率；一次性行動沿用 `doneActions`。
- 新增「今日行動」頁：從 `startHere`、當前 `phase`、未完成項目中挑 3 件，可一鍵打卡。
- 3D 願望島的工人／火光改依近 7 天完成率驅動，而非一次性勾選。
- 匯出 `.ics` 讓習慣行動進入行事曆。

**驗收**：同一習慣可連續多日打卡並保留歷史；今日頁永遠最多 3 件；3D 島反映近期活躍度。

## Phase 4｜留存與傳播

- 訪客表格可存到本機瀏覽器（IndexedDB），登入後一鍵搬到雲端。
- 每週回顧：AI 依進度建議替換卡住的行動（重用「重新生成此支柱」流程）。
- 「我的願望島」分享卡（OG 圖）。

## 維運雜項

- `package.json` 中 `"latest"` 依賴鎖定版本。
- 根目錄 `*-deploy.tar.gz` 移出或加入 `.gitignore`。
- Vercel 設定每日總生成預算上限。
