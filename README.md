# 圣诞景观瓶 · Merry Christmas

**在线打开：<https://miku997.github.io/xj-bottle/>**

> 上面这个才是网页链接，直接发给别人就能打开。GitHub 仓库只是存放代码的地方。

## 怎么玩

- 横屏打开；第一下点任意位置进入全屏／全视图，再点瓶子进入瓶内。
- 瓶内**轻点**：圣诞树 ⇄ 文字；**双指捏合**：镜头缩小回瓶外。
- 手势（需要允许摄像头）：**张开手掌** → 文字，**握拳** → 圣诞树。摄像头不可用或被拒绝时，轻点和捏合照常能用。
- 第一幕右上角 **改名字**：默认名字留空、祝福语为「圣诞快乐」。可以填「名字 + 圣诞快乐」，也可以清空祝福语只留名字，或者只留「圣诞快乐」。
- 也可以直接用网址参数：`?name=张三&wish=圣诞快乐`、`?name=张三&wish=`（只留名字）、`?wish=圣诞快乐`（只留祝福）。

## 说明

- 纯静态网页，无需服务器；Three.js、MediaPipe 模型和字体都在本仓库 `vendor/` 里，不依赖外部 CDN。
- 页面入口：`index.html`；主要逻辑：`js/main.js`、`js/scene3d.js`、`js/room.js`、`js/gesture.js`、`js/audio.js`。
- 第三方资源：Three.js（MIT）、MediaPipe Tasks Vision（Apache-2.0）、站酷快乐体 / Fredoka（SIL OFL 1.1）。
