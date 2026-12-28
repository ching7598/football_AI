足球模擬器：獨立核心檔案與雙 Worker
解壓縮後直接雙擊 soccer_physics_simulation.html。核心 JS 由傳統 script 標籤載入，不需 HTTP Server；Three.js CDN 仍需網路。
file:// 手動選擇 Brain、Physical；Skill 選用。建議手動選擇 Brain/Physical；HTTP 模式的預設讀取路徑尚未配合子目錄調整。
api_brain.js、worker_brain.js、worker_action.js、action_basic.js 以自足安裝函數封裝，HTML 將函數序列化至 Blob Worker。intent_validator.js 與 human_law.js 在主執行緒執行。
Brain 必須提供 self.brain = {decide, reset}；decide(observation,dt) 回傳 wish，reset() 清除戰術記憶。四個內附 Brain 已轉換，舊版自行處理 onmessage 的 Brain 須遷移。記憶仍由各 Brain 保存，避免改變既有戰術。
Brain API 只產生球動作意圖；非零直接施力向量拒絕。Skill 為受信任程式，勿載入不可信 Skill。隔離不是完整安全沙箱。
移除進階 NEO 射門技能；NEO 使用基本射門，保留上一版簡化戰術。物理與人體規則未改。

專案目錄結構（2026-12-28）
football_AI-main/
├── soccer_physics_simulation.html
├── replay.html
├── human_law.js
├── api_brain.js
├── intent_validator.js
├── action_basic.js
├── worker_brain.js
├── worker_action.js
├── README.txt
├── brain/
│   ├── brain_basic.js
│   ├── brain_dodge.js
│   ├── brain_neo.js
│   └── brain_pass.js
├── physcial/
│   └── physical_0.js
└── skill/
    └── skill_passShort.js

Brain 可自行預測球路、落點及攔截時機，但不得自行計算實際對球施力；應透過 shoot、pass、dribble、stopBall、zeroKick 等 API 表達動作意圖。
