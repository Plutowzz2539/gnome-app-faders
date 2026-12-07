# GNOME 应用音量合成器

适用于 GNOME Shell 50。点击快捷设置中音量行右侧的合成器按钮，可在原面板内切换到应用混音视图。同一应用的多条音频流共用一根推子。轨道上的绿色电平随声音变化，悬停应用图标可查看名称。

![应用音量面板](docs/preview.png)

## 开发预览

在项目根目录运行 `make dev`，会打开独立的 GNOME Wayland 测试窗口，并启动六路测试音。关闭测试窗口后，修改代码并重新运行即可加载新版。使用 `./scripts/dev.sh --silent` 可关闭测试音。

测试脚本需要 GNOME Shell 50、Python 3 和 libpulse-simple。Ubuntu 缺少 Mutter 测试组件时，脚本会通过 apt 下载 mutter-dev-bin，使用 bubblewrap 在测试会话中加载。

## 打包与安装

```sh
make pack
gnome-extensions install --force dist/app-faders@local.shell-extension.zip
```

首次安装后，如果扩展列表尚未出现该插件，重新登录桌面，再运行 `gnome-extensions enable app-faders@local`。

## 项目文件

- `extension/` 包含 GNOME 扩展、样式、SVG 图标和已编译的 x86-64 电平采集程序。
- `native/peaks.c` 使用 libpulse 读取每条播放流的峰值。安装 C 编译器和 libpulse-dev 后，运行 `make rebuild-peaks` 可重新编译。
- `scripts/` 包含测试窗口启动脚本和测试音发生器。
- `dist/` 保存本地生成的安装包。
