# 托盘剪影

原始资源：`deliverables/versadown-ui/materials/v001-brand-tray/tray/`。PNG 与 SVG 均直接复制，保留六边形轮廓和两道透明镂空；未重新绘制或着色。

- macOS：`vdTrayTemplate@2x.png`，36×36 RGBA，黑色 `#101418`。Tauri 2.11.5 / tray-icon 0.24.2 将方形图标显示为 18×18pt，开启 template，由系统适配菜单栏外观。
- Windows、Linux：`vd-tray-white-32.png`，32×32 RGBA，白色 `#FFFFFF`，不开启 template；显示尺寸由系统托盘决定。
- SVG 是对应设计来源，供后续维护；运行时使用编译期嵌入的 PNG，不依赖安装目录文件路径。

平台选择集中在 `src/tray_icon.rs`，托盘创建时使用。应用主题仅改变窗口图标，不再重绘托盘图标。
