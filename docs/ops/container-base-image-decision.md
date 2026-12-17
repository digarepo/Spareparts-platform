# Container base image decision (DEP151)

## Decision: node:22-slim (Debian glibc) for Node runtimes; nginx:1.28-alpine-slim for static SPAs

### Evidence

| Factor               | node:22-alpine (musl)                                                                                                                          | node:22-slim (glibc)                                                              |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| argon2 native module | No musl prebuilds — compiles from source, needs python3/make/g++ (276 MB of toolchain in the deps stage) and minutes of compile time per build | Upstream prebuilds for linux-x64/arm64 glibc — zero compile                       |
| Build VM stability   | The compile plus npm ci OOM-killed a 2 GiB build VM daemon (measured incident, 2026-12-11)                                                     | Peak memory is npm-only, far lower                                                |
| Base image size      | ~50 MB smaller runtime base                                                                                                                    | ~130 MB runtime base — irrelevant next to node_modules (~400+ MB production deps) |
| glibc/musl behavior  | musl DNS and memory-allocation edge cases are a known production risk class for Node                                                           | glibc is the platform Node.js itself tests against                                |
| Prisma engines       | Requires musl-specific engine builds                                                                                                           | Standard linux-x64/arm64 engines                                                  |
| Security surface     | Fewer packages                                                                                                                                 | More packages, but Debian security-tracked; both need routine rebuilds            |

The deciding factors are build reproducibility and memory footprint of the
BUILD, not runtime image size: the deployment target transfers images over
a ~10 Mbps link either way, and the compiled-in toolchain never reaches the
runtime stage in both cases. slim eliminates an entire failure class
(source compilation) while adding ~80 MB to a multi-hundred-MB image.

nginx stays on the slim alpine variant: it serves static files only, compiles
nothing, does not need optional dynamic modules, and the musl edge cases do not
apply to its workload. Runtime stages apply available OS security updates
during the image build, and the release workflow fails when Trivy still reports
a fixed high or critical finding.
