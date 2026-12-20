# MCU Wiring · 线束助手

Android 8.0 及以上。Kotlin、Jetpack Compose、原生 Canvas 和 Room。接线、保存和文件交换无需网络。应用启动时检查一次 GitHub 正式版本，也可以在设置中手动检查。

## 手机与电脑交换线束

1. 在手机「接线」页点工程名，新建或切换工程。点「添加模块」选择模板或空白模块。长按标题拖动模块，单指移动画布，双指缩放。点标题可修改模块和接口、保存模板或复制多份。
2. 依次点两个兼容接口，确认或更改编号。点线号可以修改或断开。在线束页点定位图标可返回画布并高亮对应线束。
3. 点接线页右上角的导出图标，或进入「设置 → 导入与导出」。点「线束 JSON」保存，点右侧分享图标通过系统分享菜单传到电脑。
4. 用 MCU AI Workbench 0.3.1 打开工程，在「设备诊断 → 线束图」选好车辆，点「导入线束」，选择 JSON 并确认。图会替换当前车辆的接线，可在面板中撤销。原有诊断配置不会被改写；新模块需在电脑端关联设备。
5. 反向传输时将工程的 `.vscode/hardware-topology.json` 或车辆专用的 `.vscode/hardware-topology.<车辆名>.json` 发到手机，再导入为新工程。0.3.0 可在备份原图后直接将同格式文件放在上述位置。

**线束 JSON** 是单工程拓扑，含坐标、自定义接口、线号与诊断绑定。**完整备份** 含所有工程、个人模板、颜色和设置，确认恢复会替换本机数据。CSV 用于表格查看，PNG 导出整幅图。模板仅提供编辑起点，接口以实物为准。

## 构建与更新

使用 JDK 17 或 21、Android SDK 35、Gradle 8.11.1，在 mobile 目录运行 `gradle testDebugUnitTest assembleRelease`。调试包使用独立的 `.preview` 后缀。正式签名使用本机忽略目录 `.signing/` 下的 wiring.p12（别名 wiring）与 password 文件；缺少签名材料时只构建未签名正式包。请单独备份密钥，不要上传到仓库。

应用识别 Norlive666/MCU-AI-Workbench 仓库正式 Release 的 `wiring-android-X.Y.Z` 标签和同版 `mcu-wiring-X.Y.Z.apk` 附件。升级时同步提高 versionName 和 versionCode，保持正式包名与签名一致。只发布电脑版 VSIX 不会触发手机更新。
