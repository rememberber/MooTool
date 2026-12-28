# Local PDF compression / 本地 PDF 压缩 / PDF ローカル圧縮

## English

Open **PDF → Compress PDF** in this Electron development checkout. Select up to 10 local PDFs, choose a mode, click Compress and select a destination supporting hard links (e.g. APFS, NTFS, ext4). The result lists old/new sizes, percentage saved, rounds and optimized/skipped image counts. Open Before/after comparison to review matching actual pages. Existing filenames receive numeric suffixes; only smaller new PDFs are written.

- **Target** defaults to 5 MB (5,000,000 bytes). It tries lossless object-stream serialization, up to eight DPI/JPEG-quality pairs and up to three refinement rounds. It prefers the highest tested fidelity fitting the target. This is bounded heuristic search, not a global optimum or guarantee. If no candidate fits, it saves the smallest tested candidate only if smaller than the original and explicitly marks the missed target. Already-small and unshrinkable files get no new copy.
- **Light / Standard / Strong**: 300/180/100 DPI and JPEG quality 90/80/60. **Custom**: 72–600 DPI, JPEG quality 20–95. DPI uses actual page/Form placement where known, including the largest shared-image usage; no upscaling, and uncertain placement keeps the original pixel dimensions.
- No page rasterization: existing text, vector operations, page order, boxes, rotation and bookmarks remain. Supported 8-bit DeviceRGB/DeviceGray JPEG and Flate images (compatible PNG/TIFF predictors included) can be re-encoded. Transparent masks, special/ICC/CMYK/indexed colors, unsupported filters, oversized images and uncertain color interpretation are preserved. JPEG can be lossy; review important pages. Specialized PDF/A, accessibility, color-management and prepress conformance are not independently certified. Encrypted, signed or malformed PDFs are refused.
- Limits: 50 MiB/500 pages per file, 250 MiB per batch, 12 megapixels per image and 36 megapixels of decoded optimizable images per document. Over-limit images stay unchanged. A bounded worker is cancellable before atomic publication; cancellation does not interrupt a commit. The selected source is hashed, then verified before compression and comparison; preview verifies the output digest as well.
- No document upload, use-history record or external tool installation. PDF-lib (MIT), jpeg-js (BSD-3-Clause) and the existing local PDF.js preview are bundled. Separate app auto-update settings are unaffected.

## 简体中文

在 Electron 开发版 **PDF → 压缩 PDF** 选择最多 10 个本地 PDF，选好模式，点击「开始压缩」并选择输出目录（需支持硬链接，如 APFS、NTFS、ext4）。结果展示前后大小、节省比例、尝试轮次及优化/跳过图片数，点击「前后对比」可逐页检查实际文件。原文件及已有文件均不覆盖，重名加编号，只保存确实更小的新文件。

- **目标大小**默认 5 MB（5,000,000 字节）。先尝试 PDF 结构无损压缩，再尝试最多 8 个 DPI/JPEG 质量组合，对首次达标区间最多细化 3 次，优先选择已尝试中画质更好的达标结果。这是有界寻优，不保证全局最优或一定达标。如果仍未达标，仅在确实更小时保存最小候选并明确提示；原文件已达标或无法缩小时不另存。
- **轻度/标准/高强度**分别使用 300/180/100 DPI、JPEG 90/80/60 质量；**自定义**支持 72–600 DPI、JPEG 20–95。已知图片实际页面/Form 放置尺寸时限制 DPI，多次使用按最大放置尺寸处理，不放大原图；不确定时保留像素尺寸。
- 不把整页转成图片，保留文字、矢量、页面顺序、边界、旋转和书签。支持常见 8 位 RGB/灰度 JPEG、Flate（含兼容 PNG/TIFF 预测器）嵌入图片。透明蒙版、特殊色彩空间、超大或不支持的图片保持原样。JPEG 有损，建议查看重要页面；不保证 PDF/A、无障碍、印刷或色彩管理规范合规。加密、签名、损坏的 PDF 不处理。
- 限制：每文件最多 50 MiB / 500 页，批量总计 250 MiB；单张图最多 1200 万像素，每文件可解码优化图片合计最多 3600 万像素，超限图片保持原样。后台工作线程支持保存前取消；正式保存阶段不会中断。压缩和实际前后预览均验证源文件摘要，预览也验证输出文件摘要。
- 全程本地，不上传、不写使用历史、不要求安装外部工具。使用 PDF-lib（MIT）、jpeg-js（BSD-3-Clause）与既有本地 PDF.js。应用独立的自动更新设置不受影响。

## 日本語

Electron 開発版の **PDF → PDF 圧縮** で最大 10 件の PDF を選択し、方式を設定して開始します。保存先はハードリンク対応（APFS、NTFS、ext4 等）が必要です。元と新しいサイズ、削減率、探索回数、画像数が表示され、同じページを圧縮前後で確認できます。元・既存ファイルを上書きせず、小さい結果のみ連番で保存します。

- **目標サイズ**の既定値は 5 MB（5,000,000 バイト）。まず構造を可逆圧縮し、必要なら DPI/JPEG 品質の 8 段階を試し、最初の成功区間を最大 3 回調整します。検証済みの高い画質を優先しますが、目標達成や全体最適は保証できません。達しなければ元より小さい最小候補だけを目標未達として保存し、既に目標内または縮小できない場合は保存しません。
- **軽度／標準／高圧縮**は 300/180/100 DPI、JPEG 90/80/60。カスタムは 72–600 DPI、JPEG 20–95。配置寸法が判明した場合のみ DPI を制限し、不明な場合は元の画素数を保持します。拡大はしません。
- ページを画像化せず、文字・ベクター・ページ順・ページ境界・回転・しおりを保持します。対応する 8 ビット RGB/グレー JPEG・Flate（対応 PNG/TIFF 予測器含む）を再符号化し、透明マスク、特殊色空間、大きすぎる画像、非対応画像は保持します。JPEG は不可逆の場合があり、重要なページは確認してください。暗号化・署名済み・破損 PDF は処理しません。PDF/A、アクセシビリティ、色管理・印刷規格の適合性は保証できません。
- 各 50 MiB・500 ページ、合計 250 MiB。画像 1 件 1,200 万画素、PDF 1 件当たり最適化対象の復号画像は合計 3,600 万画素まで。保存前にキャンセル可能で、保存時は中断しません。選択した原本と比較時の出力を照合します。
- すべてローカル。アップロード、履歴記録、外部プログラムのインストールは不要です。PDF-lib（MIT）、jpeg-js（BSD-3-Clause）、既存の PDF.js を使用します。アプリの自動更新設定には影響しません。
