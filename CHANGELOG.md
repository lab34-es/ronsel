# Changelog

## [3.8.0](https://github.com/lab34-es/ronsel/compare/v3.7.0...v3.8.0) (2026-12-22)


### Features

* record the browser's DevTools on video ([#97](https://github.com/lab34-es/ronsel/issues/97)) ([49a860f](https://github.com/lab34-es/ronsel/commit/49a860fa090cba59ba0c1180df1148ca6d260776))

## [3.7.0](https://github.com/lab34-es/ronsel/compare/v3.6.0...v3.7.0) (2026-12-17)


### Features

* move flow authoring to Claude Code and Codex in the sidebar ([#95](https://github.com/lab34-es/ronsel/issues/95)) ([71cbb16](https://github.com/lab34-es/ronsel/commit/71cbb1636905a5e05c0b49ada4387287153728dd))

## [3.6.0](https://github.com/lab34-es/ronsel/compare/v3.5.0...v3.6.0) (2026-12-17)


### Features

* start new flows with a blank document ([#93](https://github.com/lab34-es/ronsel/issues/93)) ([5c517af](https://github.com/lab34-es/ronsel/commit/5c517afba6d4c24581d2f4ea8064a6ff57049341))

## [3.5.0](https://github.com/lab34-es/ronsel/compare/v3.4.0...v3.5.0) (2026-12-17)


### Features

* search and autocomplete steps in the flow editor ([#91](https://github.com/lab34-es/ronsel/issues/91)) ([f6fcdf1](https://github.com/lab34-es/ronsel/commit/f6fcdf1e98f939214fd598ff7bee071c685c2955))

## [3.4.0](https://github.com/lab34-es/ronsel/compare/v3.3.0...v3.4.0) (2026-12-17)


### Features

* render Mermaid diagrams in flow Markdown ([#90](https://github.com/lab34-es/ronsel/issues/90)) ([302c75c](https://github.com/lab34-es/ronsel/commit/302c75cfa21145be8619e0b508c7c24b006ea110))


### Bug Fixes

* udpate screenshots ([bb28b77](https://github.com/lab34-es/ronsel/commit/bb28b77bcd3d04decf116799177ae0a92f32979b))

## [3.3.0](https://github.com/lab34-es/ronsel/compare/v3.2.4...v3.3.0) (2026-12-16)


### Features

* Redesign the workspace and add Git diffs and a file explorer ([#87](https://github.com/lab34-es/ronsel/issues/87)) ([85ba27c](https://github.com/lab34-es/ronsel/commit/85ba27ca36ae74f773659588251468b3528f8b27))

## [3.2.4](https://github.com/lab34-es/ronsel/compare/v3.2.3...v3.2.4) (2026-12-13)


### Bug Fixes

* require a generated access token for the API and sockets under --host ([#85](https://github.com/lab34-es/ronsel/issues/85)) ([f451e3d](https://github.com/lab34-es/ronsel/commit/f451e3d154b1dcefa01fdda7368ee8702884ee68))

## [3.2.3](https://github.com/lab34-es/ronsel/compare/v3.2.2...v3.2.3) (2026-12-12)


### Bug Fixes

* daybreak cors origin for websocket connections ([322e6ee](https://github.com/lab34-es/ronsel/commit/322e6ee0d77b4e6b8edfa1a64b7deb4f63547df1))

## [3.2.2](https://github.com/lab34-es/ronsel/compare/v3.2.1...v3.2.2) (2026-12-12)


### Bug Fixes

* clear every npm audit advisory, and close MQTT listeners that could not connect ([#82](https://github.com/lab34-es/ronsel/issues/82)) ([3bd2823](https://github.com/lab34-es/ronsel/commit/3bd282372d491b56ea919ea139ea06f2b2433723))

## [3.2.1](https://github.com/lab34-es/ronsel/compare/v3.2.0...v3.2.1) (2026-12-11)


### Bug Fixes

* skipCertCheck turns the certificate check off for its own request only ([#80](https://github.com/lab34-es/ronsel/issues/80)) ([944a47e](https://github.com/lab34-es/ronsel/commit/944a47e8fe65e07143418e4990dff858fa3c1506))
* stop mimic servers when the flow ends, and keep them on loopback ([#79](https://github.com/lab34-es/ronsel/issues/79)) ([afa3a0f](https://github.com/lab34-es/ronsel/commit/afa3a0f56714c14bac2c3b88a1a82976d68fde3c))

## [3.2.0](https://github.com/lab34-es/ronsel/compare/v3.1.0...v3.2.0) (2026-12-09)


### Features

* an agent skill that plans end-to-end coverage, installable from ai/skills ([#77](https://github.com/lab34-es/ronsel/issues/77)) ([b5a7a68](https://github.com/lab34-es/ronsel/commit/b5a7a68b61d6208eb872ab635c18a46769b69f9e))

## [3.1.0](https://github.com/lab34-es/ronsel/compare/v3.0.0...v3.1.0) (2026-12-08)


### Features

* screenshots, video and gif for browser steps, shown live in the report ([#75](https://github.com/lab34-es/ronsel/issues/75)) ([968d3c6](https://github.com/lab34-es/ronsel/commit/968d3c67fa3e4c818aed1b636d98664504aa7842))

## [3.0.0](https://github.com/lab34-es/ronsel/compare/v2.1.0...v3.0.0) (2026-12-03)


### ⚠ BREAKING CHANGES

* remove the remote runner ([#67](https://github.com/lab34-es/ronsel/issues/67))
* ronsel start only seeds the examples into an empty folder ([#60](https://github.com/lab34-es/ronsel/issues/60))

### Features

* add Kafka support with latent application and client helper ([#65](https://github.com/lab34-es/ronsel/issues/65)) ([94d14fd](https://github.com/lab34-es/ronsel/commit/94d14fd077fc5e3afb4c3ea4d6c9a5e5a1345846))
* add mysqlClient, a MySQL helper beside pgClient ([#70](https://github.com/lab34-es/ronsel/issues/70)) ([98bacbe](https://github.com/lab34-es/ronsel/commit/98bacbea112bab7668251916881dfdba68db1444))
* keep cookies between steps in httpClient, when a flow asks for it ([#71](https://github.com/lab34-es/ronsel/issues/71)) ([4c78e6c](https://github.com/lab34-es/ronsel/commit/4c78e6c6dafa7132f21185dccd84dcb4e8b9aef2))
* remove the remote runner ([#67](https://github.com/lab34-es/ronsel/issues/67)) ([3029455](https://github.com/lab34-es/ronsel/commit/30294552959e54ed0d7ef5edd2d7256e8ae4b97e))
* ronsel --ipc reports a run to the program that started it ([#69](https://github.com/lab34-es/ronsel/issues/69)) ([28ebc92](https://github.com/lab34-es/ronsel/commit/28ebc92a4dfb906ad8fee43a66ddad269397ad0d))
* ronsel start only seeds the examples into an empty folder ([#60](https://github.com/lab34-es/ronsel/issues/60)) ([f23fef4](https://github.com/lab34-es/ronsel/commit/f23fef40853d87b42720c69348c161a598aea6cd))


### Bug Fixes

* update handlebars, proxy-addr and the dev tools past their critical advisories ([#72](https://github.com/lab34-es/ronsel/issues/72)) ([b4bf333](https://github.com/lab34-es/ronsel/commit/b4bf3336605d818ca03eab760650b48b15d41a4b))

## [2.1.0](https://github.com/lab34-es/ronsel/compare/v2.0.0...v2.1.0) (2026-09-20)


### Features

* choose a free port, listen on loopback and open the browser ([#62](https://github.com/lab34-es/ronsel/issues/62)) ([55bcb41](https://github.com/lab34-es/ronsel/commit/55bcb4150a228a6abdd6fb6983521f8428e2cc03))

## [2.0.0](https://github.com/lab34-es/ronsel/compare/v1.10.0...v2.0.0) (2026-09-07)


### ⚠ BREAKING CHANGES

* ronsel start makes a folder a project of its own ([#57](https://github.com/lab34-es/ronsel/issues/57))

### Features

* ronsel start makes a folder a project of its own ([#57](https://github.com/lab34-es/ronsel/issues/57)) ([5681223](https://github.com/lab34-es/ronsel/commit/568122344cdcd71b3d5f847a309626eef8a1f159))

## [1.10.0](https://github.com/lab34-es/flows/compare/v1.9.0...v1.10.0) (2026-09-03)


### Features

* ability to enable/disable specific steps of a flow ([#53](https://github.com/lab34-es/flows/issues/53)) ([3f9ad67](https://github.com/lab34-es/flows/commit/3f9ad67f13d46e32cf100c81b680cfebbd3aac96))

## [1.9.0](https://github.com/lab34-es/flows/compare/v1.8.0...v1.9.0) (2026-09-03)


### Features

* latent applications for MQTT revisit. ([#51](https://github.com/lab34-es/flows/issues/51)) ([739de4b](https://github.com/lab34-es/flows/commit/739de4b9c98a59dee95bdbe249335577ff4e2513))

## [1.8.0](https://github.com/lab34-es/flows/compare/v1.7.0...v1.8.0) (2026-09-02)


### Features

* add remote flow execution on MQTT-connected agents ([#47](https://github.com/lab34-es/flows/issues/47)) ([a5b61bc](https://github.com/lab34-es/flows/commit/a5b61bc36aa1f81a53f9085d4f9300d04f23d467))

## [1.7.0](https://github.com/lab34-es/flows/compare/v1.6.1...v1.7.0) (2026-09-01)


### Features

* filters v2 for flows ([#45](https://github.com/lab34-es/flows/issues/45)) ([2e7bdaf](https://github.com/lab34-es/flows/commit/2e7bdaf304d038ffe70dd6a0fb8a0e4d4f51b9f8))

## [1.6.1](https://github.com/lab34-es/flows/compare/v1.6.0...v1.6.1) (2026-08-30)


### Bug Fixes

* release ([618ac9c](https://github.com/lab34-es/flows/commit/618ac9cf52a8cabd7faa6b827d10138d71ebd314))

## [1.6.0](https://github.com/lab34-es/flows/compare/v1.5.5...v1.6.0) (2026-08-30)


### Features

* upload via playwright ([b5a36ec](https://github.com/lab34-es/flows/commit/b5a36ec1326307c24054a43de6af7db4125a6d72))
