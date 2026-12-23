# aws-lc-sys 0.41.0 内嵌组件额外许可证据 PROVENANCE

日期：2026-12-23（Asia/Shanghai）  
范围：`research/license-final/extra/aws-lc-sys/`；只读网络 GET `raw.githubusercontent.com` 的 `aws/aws-lc`、`aws/aws-lc-rs` 官方仓库文件，以及只读 `git ls-remote` 与一次 `--filter=blob:none --no-checkout --depth=1` 临时克隆（仅读 tag 元数据与 gitlink，随后删除）。未编译 C/Rust，未修改 `license-prep`、插件目录或任何上游文件。不构成法律意见。

## 1. 已核实的来源链

| 项 | 证据 |
|---|---|
| crate | `research/license-prep/crates/aws-lc-sys-0.41.0.crate`；由真实 cargo tree 确认在 Windows CLI 的 **runtime** normal 依赖树（`aws-lc-rs 1.17.0` → `aws-lc-sys 0.41.0`；经 rustls/hyper-rustls/reqwest 等进入 exe） |
| crate 归档 SHA-256 | `1a2f9779ce85b93ab6170dd940ad0169b5766ff848247aff13bb788b832fe3f4`（来自 Cargo.lock checksum，`license-prep` 已校验） |
| crate 内 `.cargo_vcs_info.json` | `git.sha1 = 2201001603bde2dbe326ba47ad77c43a1b29c47c`，`path_in_vcs = aws-lc-sys` |
| crate 内 `Cargo.toml` `[package.metadata.aws-lc-sys]` | `commit-hash = "44766fa7daa88e5afc7fc6de3311c48eeeb02f39"` |
| `aws-lc-rs` tag | `git ls-remote --tags https://github.com/aws/aws-lc-rs.git`：`refs/tags/aws-lc-sys/v0.41.0^{}` 与 `refs/tags/v1.17.0^{}` 均指向 commit `2201001603bde2dbe326ba47ad77c43a1b29c47c`（annotated tag 对象分别 `3bc8e0d9…`、`80eac95f…`）；见 `provenance-upstream-git.txt` |
| `aws-lc` 子模块 pin | 对上述 `aws-lc-rs` commit 的稀疏无检出克隆中，`git ls-tree HEAD aws-lc-sys/aws-lc` 得到 `160000 commit 44766fa7daa88e5afc7fc6de3311c48eeeb02f39`，与 crate 的 `Cargo.toml` metadata 完全一致；`.gitmodules` 写 `path = aws-lc-sys/aws-lc`、`url = https://github.com/aws/aws-lc.git`（文件已存 `provenance/aws-lc-rs-2201001603/`） |
| 内容对应抽样 | 从 `https://raw.githubusercontent.com/aws/aws-lc/44766fa7daa88e5afc7fc6de3311c48eeeb02f39/...` 取 8 个文件，与 crate 内 `aws-lc-sys-0.41.0/aws-lc/...` 同名成员 **8/8 字节级完全相同**（见 `fetch-log.json`、`commit-crosscheck/`）：`CMakeLists.txt`、`include/openssl/base.h`、`crypto/asn1/a_bitstr.c`、`crypto/fipsmodule/ml_dsa/ml_dsa.c`、`crypto/fipsmodule/ml_kem/ml_kem.c`、`third_party/fiat/curve25519_64.h`、`third_party/s2n-bignum/s2n-bignum-imported/arm/curve25519/bignum_add_p25519.S`、`third_party/jitterentropy/jitterentropy-library/src/jitterentropy-base.c` |
| crate 自带 `aws-lc/LICENSE` | 20,338 B，SHA-256 `977c541bd25ffe36975dde25c028c0cd15ddf3d08243983b58e8a6a3d9447523`，与上游 `aws/aws-lc@44766fa.../LICENSE` **逐字节相同** |
| crate 自带 `aws-lc/third_party/fiat/LICENSE` | 1,161 B，SHA-256 `43e358d7b6eb109d0f51f7b3a090fd82607965767c25fadee39e922475de2061`，与上游同 commit `third_party/fiat/LICENSE` 相同 |

**结论（高置信）**：发布的 crate `aws-lc-sys 0.41.0` 打包自 `aws/aws-lc-rs` tag `aws-lc-sys/v0.41.0`（commit `2201001603…`），其中内嵌的 `aws-lc/` 树对应 `aws/aws-lc` commit `44766fa7daa88e5afc7fc6de3311c48eeeb02f39`。来源链由 crate 内 VCS/元数据、远端 tag、gitlink 及字节级样本四重支持；不是构建重现证明。

## 2. crate 内许可文件现状

对 `.crate`（1,958 成员）扫描后，实际随包的 license-like 文件只有 3 个：

- `LICENSE`（20,337 B，SHA-256 `728536b4160e051f86d7c9c388f704866b3d512cd7df97ac3516c65279523c4e`）：aws-lc-sys crate 顶层主 LICENSE。与上游 `aws-lc/LICENSE`（20,338 B）差 1 字节（内容基本同源，可能末尾换行差异；未改动，原样保留）。它声明 crate 的 SPDX 组合 `ISC AND (Apache-2.0 OR ISC) AND Apache-2.0 AND MIT AND BSD-3-Clause AND (Apache-2.0 OR ISC OR MIT) AND (Apache-2.0 OR ISC OR MIT-0)`，正文含 BoringSSL/OpenSSL/mlkem-native/mldsa-native/fiat/s2n-bignum/Jitter Entropy 等版权与许可说明，并在文末附 Apache-2.0、ISC、MIT、BSD-3-Clause 等全文。
- `aws-lc/LICENSE`（20,338 B，`977c541b…47523`）：即上游 aws-lc LICENSE，内容同上。
- `aws-lc/third_party/fiat/LICENSE`（1,161 B，`43e358d7…2061`）：fiat-crypto MIT 全文，已在 crate 内。

**未随 crate 打包的引用文件**：crate 的 `Cargo.toml` `include` 列表显式排除 `aws-lc/third_party/**` 的大部分，仅带入 `fiat/**/LICENSE` 及 `s2n-bignum/**/*.{S,h}`、`jitterentropy/**/*.{c,h}` 与一个 CMakeLists.txt。因此主 LICENSE 明文指向的：
- `third_party/s2n-bignum/s2n-bignum-imported/LICENSE`
- `third_party/jitterentropy/jitterentropy-library/LICENSE`
**不在 `.crate` 归档内**。crate 内 `aws-lc/third_party/` 只有 `fiat`（9 文件）、`jitterentropy`（20 文件）、`s2n-bignum`（692 文件），无独立 `LICENSE`（fiat 除外）。

## 3. 额外获取的上游原文（同一 `aws/aws-lc` commit `44766fa...`）

保存位置：`upstream-aws-lc-44766fa/`；来源 URL 形如 `https://raw.githubusercontent.com/aws/aws-lc/44766fa7daa88e5afc7fc6de3311c48eeeb02f39/<path>`，HTTP 200，完整记录在 `fetch-log.json`。

| 保存文件（相对本目录） | 上游路径 | 字节 | SHA-256 | 说明 |
|---|---|---:|---|---|
| `upstream-aws-lc-44766fa/LICENSE` | `LICENSE` | 20,338 | `977c541bd25ffe36975dde25c028c0cd15ddf3d08243983b58e8a6a3d9447523` | 与 crate 内 `aws-lc/LICENSE` 相同；可作独立上游校验副本 |
| `upstream-aws-lc-44766fa/third_party/fiat/LICENSE` | `third_party/fiat/LICENSE` | 1,161 | `43e358d7b6eb109d0f51f7b3a090fd82607965767c25fadee39e922475de2061` | 与 crate 自带相同；MIT 全文 |
| `upstream-aws-lc-44766fa/third_party/s2n-bignum/s2n-bignum-imported/LICENSE` | 同路径 | 12,053 | `41c6380384dc6065456d01405ef0b43e5fe39ba1bccc4ec67801cc66142728e5` | **crate 缺失的引用原文**；首行 SPDX `Apache-2.0 OR ISC or MIT-0`，含三套全文 |
| `upstream-aws-lc-44766fa/third_party/jitterentropy/jitterentropy-library/LICENSE` | 同路径 | 1,782 | `088d208b9d22530691f1e9406a85dd7f6f5a42e3cf23d3d6df6582408e3840f7` | **crate 缺失的引用原文**；Stephan Mueller 2017–2025 BSD-3-Clause 文本 + GPLv2 备选条款；aws-lc 主 LICENSE 声明 Amazon 选择 BSD-3-Clause 而非 GPLv2 |

另获取主 LICENSE 明示为“**仅测试/构建工具、不编译进 libcrypto/libssl**”的引用文件（放在 `referenced-not-compiled/`，**不要当作已链接进 exe 的组件**，可作为完整附件保留）：

| 保存文件 | 上游路径 | 字节 | SHA-256 |
|---|---|---:|---|
| `referenced-not-compiled/googletest/LICENSE` | `third_party/googletest/LICENSE` | 1,475 | `9702de7e4117a8e2b20dafab11ffda58c198aede066406496bef670d40a22138` |
| `referenced-not-compiled/wycheproof_testvectors/LICENSE` | `third_party/wycheproof_testvectors/LICENSE` | 11,357 | `58d1e17ffe5109a7ae296caafcadfdbe6a7d176f0bc4ab01e12a689b0499d8bd` |

`provenance/aws-lc-rs-2201001603/` 保存 `.gitmodules`（249 B，`00f931d0…fcc`）与上游 `aws-lc-sys/Cargo.toml`（2,557 B，`660eac3e…e12`）。

## 4. 仍需人工/律师复核的组件与缺口（不得写成“全部已覆盖”）

1. **mlkem-native / mldsa-native**：不在 `third_party/` 下单独成目录，而是并入 `aws-lc/crypto/fipsmodule/ml_kem/` 与 `ml_dsa/`（crate 内分别可见 `ml_kem.c`、`ml_dsa.c` 及 `mlkem/`、`mldsa/` 源文件；命中提及的 128 个文件）。主 LICENSE 声明 mlkem-native 为 Apache-2.0 OR MIT OR ISC、mldsa-native 为 Apache-2.0 OR ISC OR MIT，并附版权“The mlkem-native/mldsa-native project authors”；源码头（如 `ml_dsa/mldsa/mldsa_native.h`）带 SPDX `Apache-2.0 OR ISC OR MIT`。**未取得独立的上游 mlkem-native/mldsa-native LICENSE 文件**，主 LICENSE 也没有像 s2n-bignum 那样给出独立路径；目前只能依赖主 LICENSE 声明 + 文件内 SPDX 头 + 主 LICENSE 所含全文。建议律师核对这是否足够，并视需要从上游项目对应版本补独立 LICENSE。
2. **BoringSSL / OpenSSL / 其他历史贡献者及 Keccak/AES 参考实现（CC0）**：仅通过主 LICENSE 的归属段落和全文覆盖，crate 未附独立 `third_party/openssl` 等许可文件；未逐文件核对所有版权头，也未独立核对上游完整仓库的全部第三方清单。主 LICENSE 是当前主要依据，是否需额外收集由法务评估。
3. **prebuilt-nasm 目标文件**：`aws-lc-rs` 启用了 `prebuilt-nasm`；crate 说明这些 `.obj` 由上游 CI 从源码生成并校验。本次未逐一审计 `.obj` 内部嵌入的通知/字符串，也未验证生成用的 NASM 版本或构建环境。将其视为随 crate 提供的二进制目标，其许可来源应结合上游仓库 `aws-lc-sys/builder/prebuilt-nasm`（README 指向）进一步人工核查。
4. **crate 顶层 LICENSE 与 `aws-lc/LICENSE` 相差 1 字节**：未修改；建议打包时保留 crate 原始顶层 LICENSE 也保留/或注明上游 `aws-lc/LICENSE` 同文副本，不自行改写版权文本。
5. **未编译链接、未验证已实际嵌入的 C 对象集合**：真实 cargo tree 只确认 crate 进入 runtime 编译/链接路径；具体启用的 C 源和 target objects 需实际构建日志或产物符号验证，本次没有 MSVC/NASM 构建条件。
6. 我们的额外文件来自**与 crate 声明精确对应的上游 commit**；GitHub raw 内容为该 commit 的静态副本，未以签名 tag 验签。上游来源链见第 1 节。

## 5. 打包建议

- `THIRD_PARTY_LICENSES/extra/aws-lc-sys/`：放入 `upstream-aws-lc-44766fa/` 的 4 个许可文件 + `referenced-not-compiled/` 2 个（明确标注测试/构建工具、不链接）+ 本 `PROVENANCE.md` + `fetch-log.json`；在 `THIRD_PARTY_LICENSES/README.md` 中说明它们是 crate 主 LICENSE 所引用但 crate 未打包的上游原文，来源 commit `44766fa...`。
- 同时保留 `aws-lc-sys-0.41.0` crate 原有的 3 个许可文件（已在 runtime crate 集合中）。不要删除 `aws-lc/LICENSE` 或 fiat LICENSE。
- 以上不构成“aws-lc-sys 全部内嵌组件已完全核实/合规”的结论；第 4 节事项需负责人/律师复核并记录结论后才可在发布说明中作更强表述。
