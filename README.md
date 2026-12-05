# 琴谱工作台

**面向 Windows 与 Android 的本地钢琴练习和记谱工作台。** 把可发送 MIDI 的电钢琴接入电脑或手机，录下演奏、整理五线谱或简谱、练习导入的乐谱，并把谱面和演奏导出。项目使用 Electron 构建 Windows 桌面版，使用 Capacitor 构建 Android 版；乐谱、录音与分析默认留在本机处理。

当前版本：**0.8.0**。本项目处于初版阶段，扫描谱识别、手机 USB-MIDI 及不同电钢琴型号仍需按设备验证。

## 下载最新版

打开 [GitHub Releases → Latest](https://github.com/fox12191/piano-score-studio/releases/latest)，下载适合设备的安装包：

- **Windows 64 位**：下载 `PianoScoreStudio-0.8.0-Windows-x64.zip`，解压后运行 `PianoScoreStudio.exe`。这是免安装版本，首次下载文件较大，因为包含离线音频分析组件。
- **Android**：下载 `PianoScoreStudio-Android-v0.8.0.apk`，在手机上打开并按系统提示安装。此 APK 使用调试签名，适合个人安装。
- 发布页同时提供 SHA-256 校验文件。源码和构建说明见本仓库其余目录。

## 功能一览

- USB-MIDI 输入、屏幕琴键、录音、节拍器、音轨与电脑合成音色。
- 导入 MusicXML、MXL、PDF 和常见图片；生成和编辑五线谱、简谱，支持谱面练习与多种格式导出。
- 从短音频片段生成两种难度的钢琴编配，并查看实时和弦；分析结果需要人工校对。
- Windows 桌面版提供 Audiveris 印刷谱识别；Android 版提供横向触屏琴键和本机分享导出。

## 开始使用

- [中文使用教程](docs/使用教程.md)
- [从源码构建与功能细节](README.md#构建与测试)
- [第三方组件与许可证说明](NOTICE.md)

源码按 [MIT 许可证](LICENSE) 提供。第三方依赖与识别组件继续按各自许可证发布，详见 NOTICE 和对应上游项目。

## 打开程序

如果旧版窗口仍开着，先关闭旧窗口。双击桌面「琴谱工作台」快捷方式，或在项目中双击 `Start-Piano.cmd`。新版程序目录为 `release\v0.8.0\PianoScoreStudio-win32-x64`，单独移动程序时请一起移动整个目录。新版会读取已有的本机谱稿、录音和设置。

## Android 手机版

- 安装包位于 `release\v0.8.0\琴谱工作台-Android-v0.8.0.apk`。把 APK 传到 Android 手机上，允许为文件管理器开启「安装未知应用」，然后安装。此 APK 是本机调试签名，适合个人安装，不是应用商店发布包。
- 手机版保留同一套谱面、标签、谱式切换、练习、录音、音轨、回放和导出界面。布局针对触屏压缩，底部琴键横向排列并可左右滑动。谱稿和设置保存在手机本机，与 Windows 数据分开。
- 可导入 MusicXML、XML、MXL，以及 PDF 和图片原件。PDF / 图片在手机上能预览和翻页，但 Android APK 未捆绑 Audiveris，因此无法完成印刷谱 OCR；程序会提示用 Windows 桌面版识别，或先转成 MusicXML/MXL。
- AI 转谱可从 WAV、MP3、FLAC、OGG 导入。手机本地 Basic Pitch 按多音符识别，并以轻量算法估计旋律、速度和和弦，每次片段限制为 60 秒。这个手机模型没有桌面版的人声分离和 SwiftF0，混合歌曲容易把伴奏当成旋律，结果需要校对。
- PDF、PNG、MusicXML、MXL、MIDI、WAV、MP3、FLAC 可生成到手机分享面板，再选择保存到「文件」或分享给其他应用。Android 版 USB-MIDI 通过标准 USB MIDI 1.0 与 OTG 连接；不同手机供电、OTG 线及 V70 的 USB 兼容性仍需真机检查。无法提供 USB 主机功能的手机可用触屏琴键练习和录制。
- 手机 APK 构建需要 Node.js 22+、JDK 21 和 Android SDK 36。先运行 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup-android.ps1` 安装命令行构建工具并接受 Android SDK 许可证，再运行：

```powershell
npm.cmd ci
npm.cmd run android:add  # 只在首次生成 android 工程时运行
npm.cmd run package:android
```

APK 输出到项目 `release\v0.8.0`。`npm.cmd run android:sync` 可只同步前端代码，不构建 APK。构建工具下载地址和 SHA-256 校验值记录在安装脚本中。

## 本次手机版本检查

- Android APK 与 Windows 免安装版均已在项目内重新打包。Android 版已安装并在连接的手机上启动，已确认主界面打开且底部为横向琴键布局；手机触屏弹奏音频和长时间使用仍建议在目标手机上实际体验。
- 未连接特伦斯 V70 做 USB-MIDI 测试；OTG 供电、设备枚举、踏板和 V70 音色切换仍需实琴验证。桌面版的印刷五线谱识别可用 Audiveris，Android 包不含 Audiveris，手机只能预览扫描件，扫描谱需先转成 MusicXML/MXL 后导入。

## 打开并校对乐谱

1. 用「文件 → 打开文件」或 `Ctrl+O` 选择一个或多个文件，也可以拖入谱面区域。支持 MusicXML、XML、MXL、PDF、PNG、JPG、JPEG、TIF 和 TIFF。琴谱工程使用 `.piano`。
2. 印刷谱会逐页转图、校正方向并识别。右侧「原件预览」可查看页码、方向和结果。必要时转动 90° 后点「重识别本页」。未识别的页会列出页码和失败阶段，其他已识别页仍可查看。
3. 对照原件校对音符。标题或速度未识别时可点「曲名与速度」填写，确认后即可练习。图片识别可能误读音高、节奏、指法和踏板记号，按原件核对后再练习或导出。
4. 点「五线谱」或「简谱」切换。旁边的「经典版式」参考《早操》的居中曲名、速度标记和钢琴双谱表排版，沿用原谱可用的换行；也可以切到「紧凑版式」。简谱以调号对应的大调主音为 `1`，关系小调以 `6` 为主音。小节上的星号提示有连音组、装饰音或其他需对照的记号。播放按谱面顺序推进。

点谱面右上角的全屏按钮，或按 `F11` 进入谱面全屏。全屏中可以切换谱式、缩放、练习和改谱，按 `Esc` 或再按 `F11` 返回工作区。左侧悬浮工具栏可抓住顶部手柄拖动，双击手柄归位。聚焦手柄后也可按方向键移动，按 `Home` 归位。

- **琴键选音**。在任一谱式上右键点音符，点琴键试听，在旁边选择八度。「添加音符」在同拍补一个和弦音，也可修改音高或删除。右键点休止符可换成同样时值的音符。
- **拖动音符**。左键上下拖动，预览目标音高，松开应用。音符按调号移动，保留拍位和时值。拖动时按 `Esc` 取消。改音或删除有延音线相连的音符时，会一起处理整条延音。
- **插入符号**。右键点五线谱的线或空白拍位，可插入强弱、踏板和速度记号。右键点五线谱音符，可添加断奏、重音、保持音或延长记号，再点同一个符号可移除。符号保存到乐谱和工程，当前谱面试听会应用强弱、速度与踏板记号。
- **撤销和教程**。右键菜单里的「返回上一步」或 `Ctrl+Z` 可撤销修改。左下角「设置 → 新手教程」有七段可暂停、重播的操作动画，包含 AI 音乐转谱、实时和弦及选择练习起点。

「文件 → 新建乐谱」可设置曲名、调号、拍号和速度。录制后可生成谱稿。「文件 → 保存工程」保存可继续编辑的谱面、原始演奏、音轨及视图状态。关闭有修改的标签时会询问是否保存。可拖动标签排序。底部面板可拖动上边缘调整高度，主题在左下角设置。

## AI 音乐转谱

1. 从左上角「查看 → AI 音乐转谱」或标签旁的波形图标打开，选择 WAV、MP3、FLAC 或 OGG 文件，最大 64 MB。
2. 选择识别方式。有人声的音乐使用「歌曲转谱 · 人声与和弦」，纯钢琴或单件乐器使用「乐器转谱」。
3. 填写起止时间，每次选 1 至 120 秒。歌曲模式会检测节拍和速度，BPM 可以留空。拍号可选 4/4、3/4 或 2/4，默认 4/4。速度或拍号与原曲不符时可填写后重试。
4. 点「生成两种难度」。歌曲模式的两份谱都以主唱为旋律，左手配和弦。入门版节奏较简洁，进阶版使用分解和弦，并可勾选「在句尾加花」。两份谱分别打开在标签页，可以试听、校对、练习、切简谱并导出。

歌曲模式先用 Spleeter 分离人声、鼓、低音和其他伴奏，再用 SwiftF0 提取主唱音高。和弦识别会分离基音与泛音、参考低音走向及调性，并用连续状态筛选平稳的和弦进行。和弦名称显示在五线谱和简谱上方，随 MusicXML、MXL、PDF、PNG 一起导出。

编配会控制左右手音域和声部跨度，必要时把主旋律整体移一个八度。加花使用当前和弦音并避开主唱音符，左手以较弱的力度衬托旋律。乐句里很短的辅音间隙会并入音符，排版按节拍连梁。人声弱、多人合唱、滑音或伴奏漏进人声时，仍可能出现误音。可以先选一段主唱清晰的短片段校对。模型与运行组件随程序提供，分析在本机完成，界面显示阶段与进度，也可以取消。

## 实时和弦与定位练习

- **实时和弦**。点左侧悬浮栏的「实时和弦」，或从「查看」菜单打开。面板用短高音谱表和低音谱表分别显示当前按住的音，常见三和弦和七和弦会显示名称。按 C4 分手，低于 C4 的音归左手，C4 及以上归右手。支持电钢琴 MIDI、电脑键盘和屏幕琴键。
- **选择练习起点**。左键点五线谱或简谱上的音符定位到该组，点五线谱小节里的空白谱线可选中该小节的第一组音。点「开始练习」后从选中的位置开始，练习中也可点击跳转。上下拖动仍用于改音。

## 录制与导出

- **输入**。用可传数据的 USB 线连接电钢琴，从悬浮工具栏打开「MIDI 输入」，点「连接 MIDI 设备」。看到「端口已打开」后，用琴弹几下并检查「已收到 MIDI 演奏信号」和按键、松键、力度、踏板记录。「重新检测 MIDI」会重新打开输入端口。也可以用底部竖向琴键或电脑键盘。默认 `A` 是 C4，`Z` 是 C3。
- **录制**。在「音轨」中选定录音轨，再开始录制。可使用节拍器与一小节预备拍。从播放头位置录入。原始演奏与谱稿单独保存，多个音轨可混音回放，也可静音和独奏。一次录制最多 3 分钟或 3500 个音。
- **试听**。在底部选择当前谱面、全轨混音或选定音轨。可暂停、点击时间线跳转，或勾选循环并填写起止小节。事件视图显示时间、小节、轨道、按键、松键和踏板。软件钢琴加强了低音与低音泛音，实时弹奏和音频导出使用相同的音色。
- **导出**。在右上角选格式，再点「导出」设置来源、范围和速度。选择「原始演奏」可导出最近一次录制，或选择单条音轨或全轨混音。试听会显示所选范围的波形。PDF 和 PNG 按当前谱式及版式排版，MusicXML 和 MXL 保存可编辑的乐谱，MIDI 保存演奏事件。WAV、MP3 和 FLAC 使用电脑音色，试听与导出每段最多六分钟。

## 构建与测试

从源码构建需要 64 位 Windows 与 Node.js 22.12 或更新版本。在项目目录运行以下命令。

```powershell
npm.cmd ci
npm.cmd run setup:omr
npm.cmd run setup:song
npm.cmd run package:win
$env:PIANO_STUDIO_TEST_PACKAGED = '1'
npm.cmd test
```

桌面测试覆盖文件导入、页码与重试、谱式和版式切换、原生全屏、教程动画、音符拖动与撤销、插入符号、低音 WAV 输出、多标签、主题、两轨录制、工程保存以及八种导出格式。新增测试覆盖 WAV 实际转谱与 MusicXML 重新导入、双手实时谱和鼠标选起点。打包版另用 MP3、FLAC 和 OGG 样例验证了片段转谱，并检查了中途取消和损坏音频。MIDI 录制与实时和弦测试使用模拟输入，实体琴的按键与踏板仍需连接实琴验证。构建后可用 `npm.cmd start` 打开源码版。

歌曲分析组件的安装脚本会下载校验过的 Python 3.13.14 便携运行时和固定版本的 Spleeter ONNX 模型。Python 依赖版本固定在 `scripts/song-requirements.txt`。源码构建时需要带 pip 的 64 位 Python 3.13，打包后的软件自带运行时。

## 项目分支与版本

- `main` 保存可发布的稳定版本；每次发布使用 `v主版本.次版本.修订号` 标签，例如 `v0.8.0`。
- `develop` 用于日常开发。每次功能改版或修复都从 `develop` 新建独立分支，例如 `feature/0.9.0-mobile` 或 `fix/midi-input`，完成后合并回 `develop`。
- 发布时把验证完成的 `develop` 合并到 `main` 并创建版本标签。后续要求同步 GitHub 时，按当前工作分支推送；不会把未发布改动直接覆盖稳定版。
- 详细操作见 [分支与贡献说明](CONTRIBUTING.md)。

识别对比使用了 Vocadito 的 12、19、31 号人工基频标注人声，混入程序生成的钢琴伴奏。以标注的有声帧计算半音音高匹配，Basic Pitch 候选显著音约为 57%，分离后的新主旋律识别约为 77%。这是这组三段测试音频的指标。真实歌曲的效果取决于录音与编曲，导出前可对照试听。 [Vocadito 数据与标注](https://zenodo.org/records/5578807)

## 上游组件

- Electron 提供 Windows 窗口与文件对话框。 [Electron](https://github.com/electron/electron)
- Audiveris 识别印刷谱，PDF.js 和 UTIF 负责本地原件转图。 [Audiveris](https://github.com/Audiveris/audiveris) · [PDF.js](https://github.com/mozilla/pdf.js) · [UTIF](https://github.com/photopea/UTIF.js)
- OpenSheetMusicDisplay 排版五线谱，JSZip 处理 MXL，Tone.js MIDI 写出演奏文件。 [OpenSheetMusicDisplay](https://github.com/opensheetmusicdisplay/opensheetmusicdisplay) · [JSZip](https://github.com/Stuk/jszip) · [Tone.js MIDI](https://github.com/Tonejs/Midi)
- Spotify Basic Pitch TS 1.0.1 及其模型通过 TensorFlow.js 3.21.0 本地识别音高，两者采用 Apache-2.0。VexFlow 1.2.93（MIT）绘制实时谱表。构建随附上游许可证。 [Basic Pitch TS](https://github.com/spotify/basic-pitch-ts) · [TensorFlow.js](https://github.com/tensorflow/tfjs) · [VexFlow](https://github.com/0xfe/vexflow)
- Spleeter 4stems 分离歌曲声部，使用固定校验值的 ONNX 转换权重。Deezer 模型采用 MIT，转换实现采用 Apache-2.0。SwiftF0 0.1.2（MIT）提取人声基频，librosa 0.11.0（ISC）提供节拍及频谱分析，ONNX Runtime 1.23.2（MIT）在本机推理。模型目录保留许可证与 NOTICE，Python 依赖的许可证随运行时保留。 [Spleeter](https://github.com/deezer/spleeter) · [Spleeter ONNX](https://github.com/madewith-bestpractice/spleeter-4stems-onnx) · [SwiftF0](https://github.com/lars76/swift-f0) · [librosa](https://github.com/librosa/librosa)
- LAME.js 1.2.7（LGPL-3.0）和 libflac.js 5.6.0（MIT）在本机编码 MP3 和 FLAC，随程序保留组件许可证。 [LAME.js](https://github.com/shijinyu/lamejs) · [libflac.js](https://github.com/mmig/libflac.js)
