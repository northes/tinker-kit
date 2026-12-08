# 修复 SSH 导入 OCI 镜像归档时缺少 Docker 清单

## 现象

在镜像管理中，从本机选择 tar 并导入 SSH 主机时，远端 Docker 返回 `open /var/lib/docker/tmp/docker-import-2296094090/blobs/json: no such file or directory`。

## 根因

`imageimport.go` 根据用户确认的标签重写导入包。它识别到 `oci-layout` 时重写 OCI `index.json`，并丢弃兼容用的 `manifest.json`。经典 Docker 镜像存储发现 `manifest.json` 缺失时会走旧格式加载，把顶层的 `blobs` 当成镜像目录并尝试读取 `blobs/json`。 [Moby 经典镜像加载实现](https://github.com/moby/moby/blob/v27.5.1/image/tarexport/load.go)

## 尝试与误区

从 `docker image save` 的双格式归档中只去掉 `manifest.json` 和 `repositories`，本机 Docker 拒绝加载并报告 `invalid archive: does not contain a manifest.json`。Go 回归测试也捕获到应用生成的 tar 缺少兼容清单。直接把原清单拷回归档会恢复其中的旧标签，绕过导入前对用户确认标签的冲突检查。

## 最终方案

根据经过校验的 OCI 描述符重新生成 Docker 兼容清单。单平台 OCI 包直接引用对应的配置和层，多平台双格式包沿用导出时为经典 Docker 选定的平台。两份清单都写入用户确认的标签。没有兼容清单且含多个候选平台的纯 OCI 包仍通过 OCI 索引加载，经典镜像存储需要明确单平台的归档。

本机 Docker 已实际加载改写后的归档并读出新标签和 `linux/arm64`。Go 回归测试覆盖单平台兼容清单、OCI 索引完整性、原选架构和标签重写。Go 全量测试和前端构建通过。

## 预防与检索关键词

检查归档重写时，同时核对 `index.json` 与 `manifest.json` 的标签、架构和 blob 路径。检索词包括 `docker-import`、`blobs/json`、`oci-layout`、`docker image load`、经典镜像存储、SSH 导入。

## 变更记录

- 2026-12-07 记录归档重写导致的缺失清单问题及实测结果。
