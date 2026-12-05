# 第三方组件与版权说明

本仓库中的原创源代码按根目录 [LICENSE](LICENSE) 所列 MIT 许可证发布。该许可不改变第三方依赖、识别工具、模型和数据集各自的许可证或使用条件。

## 主要组件

| 组件 | 用途 | 许可证 / 说明 |
| --- | --- | --- |
| Electron、Capacitor | Windows 桌面与 Android 容器 | MIT；各自许可文本随对应发行包或上游发布 |
| OpenSheetMusicDisplay、VexFlow、PDF.js、UTIF、JSZip、Tone.js MIDI | 乐谱显示、图像和文件解析、MIDI 导出 | 按各自上游许可证发布，版本锁定于 `package-lock.json` |
| Spotify Basic Pitch TS、TensorFlow.js | 本机音频音高识别 | Apache-2.0；随发行包保留上游声明 |
| Audiveris | 印刷乐谱识别 | AGPL-3.0。许可证文本见 `desktop/Audiveris-LICENSE.txt`；安装/打包脚本按固定版本获取，不将其许可证并入本项目 MIT 许可 |
| Spleeter 模型、SwiftF0、librosa、ONNX Runtime | 本机歌曲声部分离与分析 | 组件、转换实现和模型分别适用其上游许可证；随模型保留的 NOTICE 与许可证应一并保留 |
| LAME.js、libflac.js | MP3、FLAC 音频编码 | 分别按 LGPL-3.0 与 MIT 发布；发行包保留对应许可声明 |

准确的直接依赖版本见 `package.json` 和 `package-lock.json`。可下载工具、Python 依赖和模型由 `scripts` 下的安装脚本固定版本及校验值；下载内容保存在本机 `.tools` 目录，不纳入 Git 仓库。发行包中的完整第三方声明由打包脚本生成，并应与其所携带的组件一起保留。

## 商标与测试素材

“琴谱工作台”及项目图标用于标识本软件；第三方产品名、商标和链接归其各自权利人所有。仓库中的测试乐谱为合成或专门用于软件验证的样例；若新增外部音乐、乐谱或数据集，请先确认其许可允许随项目发布，并注明出处。
