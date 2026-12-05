# 分支与贡献说明

## 分支约定

- `main` 是稳定发布分支，只放已经完成发布检查的版本。
- `develop` 是后续日常开发的集成分支。
- 每次功能改版或问题修复都从 `develop` 创建一个独立分支，完成后推送该分支并合并回 `develop`。分支名使用 `feature/简短说明`、`fix/简短说明` 或带版本号的形式，例如 `feature/0.9.0-mobile`。
- 准备发布时，将 `develop` 合并到 `main`，更新版本号并创建 `v主版本.次版本.修订号` 标签，例如 `v0.8.0`。

## 常用 Git 命令

在项目目录执行以下命令即可，不需要 GitHub Desktop：

```powershell
git switch develop
git pull --ff-only origin develop
git switch -c feature/简短说明
# 修改项目并完成需要的检查后
git add -A
git commit -m "说明本次改动"
git push -u origin feature/简短说明
```

之后继续在该功能分支提交并推送。合并到 `develop` 后再开始下一个改动分支；不要把未完成改动直接提交到 `main`。项目维护者可按版本需要调整分支名，但应保留稳定分支与开发分支的区分。

## 提交内容

- 将源代码、必要文档、锁定依赖版本和可复现的构建脚本提交到仓库。
- 不要提交 `node_modules`、`dist`、`release`、`.tools`、Gradle 构建缓存、个人音频/乐谱、签名密钥或访问令牌。构建产物通过项目内脚本生成。
- 新增第三方组件或模型时，记录来源、固定版本、许可证和必要的署名，并更新 `NOTICE.md`。
- 改动界面或功能时，同步更新中文 README 或 [使用教程](docs/使用教程.md)。

## 许可证

本项目原创部分采用 MIT 许可证。依赖、模型和外部识别工具仍受各自许可证约束，详见 [NOTICE.md](NOTICE.md) 与上游项目说明。
