# 依赖与许可

DSH Flow Studio 的原创代码采用 [MIT 许可证](./LICENSE)。本项目是独立开发的社区插件，与 DeepSeek 官方没有隶属关系。第三方组件沿用各自的许可。运行包中附带 Playwright Core 及其许可证，浏览器程序由本机提供。

PDF 文字提取使用 unpdf 3.1.0（MIT）及其自带的 PDF.js，相关许可文件随 node_modules/unpdf 发布。DOCX 文字提取使用 fflate 解压主文档 XML。开发工具和离线联调样本不随插件运行。

前端与宿主构建使用 React（MIT）、Lucide（ISC）、diff（BSD-3-Clause）、Ajv（MIT）、fflate（MIT）、esbuild（MIT）和 Playwright（Apache-2.0）。DSH 提供客户端 React 运行环境。第三方依赖的许可原文随发布包附带，第三方名称和商标归各自所有者。

项目参考 DeepSeek Harness 的公开插件接口和 Playwright 的公开测试接口，均为独立实现。
