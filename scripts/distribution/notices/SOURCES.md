# 依赖声明补充来源

`licenses.mjs` 优先读取实际安装包内的声明文件，其次提取该包 README 中附带的许可段落。AWS SDK 与 Canvas 的独立子包使用同一项目、相同声明类型的主包附文。下列补充文件只对应表中版本，升级依赖后需重新核对。

| 依赖 | 来源 | 记录 |
| --- | --- | --- |
| saxes 5.0.1 | [对应版本](https://github.com/lddubeau/saxes/blob/v5.0.1/LICENSE) | 含上游附带的声明 |
| @vue/devtools-api 6.6.4 | [npm 对应提交](https://github.com/vuejs/devtools-v6/blob/df6ab6bb7791a7a525a97990de73b3ea5e9a1941/LICENSE) | 仅补充 vue-router 引用的旧版 |
| koa-compose 4.1.0 | [上游项目说明](https://github.com/koajs/compose/blob/master/LICENSE) | [该版本提交](https://github.com/koajs/compose/tree/06e82e65a368ac12cd6405beaf19fd5d208a1477)和 npm 包未附独立文件，项目现有附文仅供对照，保留在复核队列 |

归档清单记录文件摘要。公开发布或商业分发由项目负责人核对主体授权、依赖适用版本、名称与素材。
