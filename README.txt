足球 AI：動作與決策分離版

啟動：在解壓縮目錄開啟 PowerShell，執行 python -m http.server 8000
瀏覽 http://localhost:8000/soccer_physics_simulation.html
Three.js 仍使用原本 CDN，需要網路。直接開 HTML 時內嵌基礎動作備援，Brain 和 Physical 需手動選擇。

選擇 brain_basic.js / brain_energySaver.js / brain_passFree.js / brain_dodge.js 其中一個。
可選 skill_passShort.js，再載入球員。每位球員獨立 Worker，選配只影響之後新增的球員。
舊 skill_energySaver、skill_passFree、skill_dodge 不相容，不要載入。
Brain 互斥；節能與空檔傳球目前沒有合併版。

動作介面 self.actions：context={obs,dt,memory}，可讀視野與 Brain 提供的記憶（目前僅球）。
shoot(c,target,options={})：全力，預設保留原射門仰角。
pass(c,target,options={})：朝目標腳底的水平位置全力出球。選配精準短傳覆寫此函數。
move(c,target,arrivalMs=0,options={})：0 表示全速，正數依距離/時間計算，支援 speed、effort、coast。
turn(c,target,options={})：可指定 angle 或 delta。
stopBall(c,options={})：抵銷三軸速度，受最大力道限制。
dribble(c,target,arrivalMs,options={})：回傳 move、kick、turn；依地面阻力估計出球，lead 預設 0.55m。
所有 target 可用座標、物件或可見物件 ID；記憶中的物件可由 Brain 放入 memory.objects（ID 索引）。
動作不保證成功：Human Law 仍限制體力、視野、冷卻、方向誤差、最大力道；移動與盤球時間為估計，沒有新增跳躍物理。
空檔 Brain 保留原本候選與掃視邏輯，無目標仍回歸基本射門；球門候選使用 shoot 而非 pass。
精準短傳以抵達速率 2m/s 為預設，力道不足時優先維持可達的目標方向，無法完全消除側向速度時仍受最大力道限制。
