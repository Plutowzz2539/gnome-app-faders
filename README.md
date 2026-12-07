# App Faders

GNOME 快捷设置里的应用音量合成器。点击主音量右侧的合成器按钮，每个应用都有一根独立的推子。

![快捷设置中的应用音量推子](docs/preview.png)

**支持 GNOME Shell 50。** 从源码安装：

```sh
make pack
gnome-extensions install --force dist/app-faders@plutowzz2539.github.io.shell-extension.zip
```

重新登录后，在「扩展」中启用 **App Faders**。

实时电平使用系统的 PipeWire 工具和 GStreamer PipeWire、level 插件。
