# Chrome Web Store 产品详情文案

ReqFreedom 应用商店上架文案，覆盖扩展内置的全部 10 种语言。主打**直观易懂、零技术黑话、直奔核心功能**，打开 Chrome Web Store 开发者后台按语言直接复制粘贴即可。

## 后台字段与素材对照

| 商店字段 | 来源 | 操作 |
| --- | --- | --- |
| 名称 Name | `manifest.json` 的 `__MSG_extName__` | 自动从安装包读取，无需手填 |
| 摘要 Summary（≤132 字符） | `manifest.json` 的 `__MSG_extDescription__` | 自动从安装包读取（来源：`apps/extension/public/_locales/*/messages.json`，10 语言均 ≤122 字符） |
| 详细说明 Description（≤16000 字符） | 商店后台逐语言填写 | 按下方「一、详细说明」对应语言粘贴 |
| 分类 Category | 商店后台 | 推荐 `Developer Tools`（开发者工具） |
| 官方主页 Homepage URL | 商店后台 | `https://share-man-man.github.io/req-freedom/` |
| 支持地址 Support URL | 商店后台 | `https://github.com/share-man-man/req-freedom/issues` |
| 隐私政策 Privacy policy URL | 商店后台 | `https://share-man-man.github.io/req-freedom/privacy` |
| 隐私事项 Privacy practices | 商店后台，仅英文 | 按下方「二、隐私事项」填写（供商店审核） |

### 待上传商店图片清单

位于 `apps/extension/.output/store-assets/out/`：

| 后台槽位 | 尺寸 | 本地文件 |
| --- | --- | --- |
| 主截图 1（规则管理主页） | `1280 × 800` | `apps/extension/.output/store-assets/out/01-rule-list.png` |
| 主截图 2（模拟返回编辑） | `1280 × 800` | `apps/extension/.output/store-assets/out/02-editor-mock.png` |
| 主截图 3（Header 改写编辑） | `1280 × 800` | `apps/extension/.output/store-assets/out/03-editor-headers.png` |
| 主截图 4（请求命中日志） | `1280 × 800` | `apps/extension/.output/store-assets/out/04-request-log.png` |
| 主截图 5（弹窗快捷控制） | `1280 × 800` | `apps/extension/.output/store-assets/out/05-popup.png` |
| 小型宣传图块 Small promo tile | `440 × 280` | `apps/extension/.output/store-assets/out/promo-tile.png` |
| 大型横幅 Marquee promo tile | `1400 × 560` | `apps/extension/.output/store-assets/out/promo-marquee.png` |

---

## 一、详细说明（逐语言粘贴到商店后台）

### English (en)

```text
Debug, redirect, and mock web requests right inside your browser — no external proxy needed.

ReqFreedom puts everyday request debugging tools in one clean workspace so you can test edge cases, fix CORS issues, and develop without waiting on backend changes.

• Block, Redirect & Edit URLs: Block unwanted requests, redirect live endpoints to your local server, update URL query parameters, or force HTTPS automatically.
• Modify Request & Response Headers: Set, append, or remove headers in seconds for cross-origin testing, authentication, cache control, or mobile device switching.
• Mock Responses & Slow Networks: Return custom status codes, headers, and response data — or tweak real server responses on the fly — and simulate 3G or custom network speeds.
• Rewrite Requests & Inject Scripts: Edit outgoing request payloads before they are sent, or inject custom scripts and styles into matching pages.
• Instant Controls & Hit Log: Toggle groups and rules from the popup, check which rules fired on the current page, trace every match in the request log, and undo changes anytime.
• Ready Out of the Box & Private: Includes ready-made templates, easy import/export, tab scoping, dark mode, and 10 languages. No accounts, no tracking — everything stays locally in your browser.

Documentation: https://share-man-man.github.io/req-freedom/
GitHub: https://github.com/share-man-man/req-freedom
```

### 简体中文 (zh-CN)

```text
无需配置外部代理，在浏览器里就能轻松调试和改写网页请求。

ReqFreedom 将日常接口联调与前端排查所需的功能集中在一个简洁的工作台中，帮你快速复现异常状态、解除跨域限制、无需等待后端接口即可推进开发。

• 拦截、重定向与修改网址：一键屏蔽指定请求，将线上接口转发到本地测试环境，自动增删网址参数或强制跳转 HTTPS。
• 改写请求头与响应头：快速添加、修改或移除请求头与响应头，轻松处理跨域调试、身份认证、禁用缓存或切换移动端标识。
• 模拟接口返回与弱网环境：自定义状态码、响应头与返回内容，或在真实返回的基础上局部修改数据；支持常见弱网预设与自定义限速。
• 改写请求内容与注入代码：发出请求前修改请求数据，或按网页地址自动注入自定义样式与脚本。
• 随手开关与命中排查：在扩展弹窗中一键启停规则并查看当前页触发状态；通过请求日志逐条核对命中结果，支持随时撤销修改。
• 开箱即用，注重隐私：内置常用规则模板、便捷导入导出、按标签页限定范围、深色模式与 10 种语言；无账号、无追踪，所有配置仅存于本地。

在线文档：https://share-man-man.github.io/req-freedom/zh/
GitHub：https://github.com/share-man-man/req-freedom
```

### 繁體中文 (zh-TW)

```text
無需架設外部代理，在瀏覽器裡就能輕鬆除錯與改寫網頁請求。

ReqFreedom 將日常介面聯調與前端排查所需的功能集中在一個簡潔的工作台中，幫你快速重現異常狀態、解決跨網域限制，不用等待後端就能繼續開發。

• 攔截、重新導向與修改網址：一鍵封鎖指定請求，將線上介面轉發至本機測試環境，自動增刪網址參數或強制跳轉 HTTPS。
• 改寫請求標頭與回應標頭：快速新增、修改或移除標頭，輕鬆處理跨網域除錯、身分驗證、停用快取或切換行動裝置識別。
• 模擬介面回應與慢速網路：自訂狀態碼、標頭與回應內容，或在真實回應上局部修改資料；支援慢速網路預設與自訂限速。
• 改寫請求內容與注入程式碼：送出請求前修改請求資料，或依網頁網址自動注入自訂樣式與指令碼。
• 隨手開關與命中紀錄：在彈出視窗一鍵啟停規則並查看目前分頁觸發狀態；透過請求日誌逐筆核對命中結果，隨時復原修改。
• 開箱即用，重視隱私：內建常用範本、便利匯入匯出、依分頁限定範圍、深色主題與 10 種語言；無帳號、無追蹤，所有設定僅存於本機。

線上文件：https://share-man-man.github.io/req-freedom/
GitHub：https://github.com/share-man-man/req-freedom
```

### 日本語 (ja)

```text
外部プロキシ不要。ブラウザの中だけで Web リクエストを簡単にデバッグ・書き換えできます。

ReqFreedom は、日々の API 検証やフロントエンド開発に必要な機能をひとつのすっきりした画面にまとめたツールです。バックエンドを待たずにエラー再現や画面確認を進められます。

• ブロック・リダイレクト・URL 変更：不要なリクエストの遮断、本番 API のローカル転送、クエリパラメータの追加・削除、HTTPS 自動切り替えに対応。
• ヘッダーの変更：リクエスト／レスポンスヘッダーの追加・上書き・削除を数秒で設定。クロスドメイン確認、認証、キャッシュ無効化、モバイル表示の検証に便利です。
• レスポンスのモックと通信制限：任意のステータスや内容で応答を返したり、実際の応答の一部だけを書き換えたりできます。低速回線の再現にも対応。
• リクエスト内容の変更とコード注入：送信前のリクエストデータを編集したり、指定ページへ独自のスタイルやスクリプトを自動挿入できます。
• ワンクリック操作と履歴確認：ポップアップからルールをすぐオン／オフし、現在タブでの適用状況を確認。ログで一致結果を追いかけ、変更の取り消しも簡単です。
• すぐ使えてプライバシーも安心：定番テンプレート、簡単なインポート／エクスポート、タブ単位の適用範囲、ダークモード、10 言語対応。アカウント不要・追跡なしでローカル完結。

ドキュメント: https://share-man-man.github.io/req-freedom/
GitHub: https://github.com/share-man-man/req-freedom
```

### 한국어 (ko)

```text
외부 프록시 설정 없이 브라우저 안에서 웹 요청을 간편하게 디버깅하고 수정하세요.

ReqFreedom은 일상적인 API 테스트와 화면 검증에 필요한 기능을 깔끔한 작업 공간에 담아, 백엔드 변경을 기다리지 않고도 빠르게 개발하고 오류 상황을 재현할 수 있게 도와줍니다.

• 차단, 리디렉션 및 URL 수정: 원치 않는 요청 차단, 운영 API를 로컬 서버로 전달, URL 매개변수 추가·삭제, HTTPS 자동 전환을 지원합니다.
• 요청 및 응답 헤더 수정: 몇 초 만에 헤더를 추가·수정·삭제해 교차 출처 테스트, 인증, 캐시 비활성화, 모바일 환경 확인을 손쉽게 처리하세요.
• 응답 모의 및 느린 네트워크 시뮬레이션: 원하는 상태 코드와 내용으로 응답을 반환하거나 실제 서버 응답의 일부만 수정할 수 있으며, 3G 및 사용자 지정 속도 제한도 시뮬레이션합니다.
• 요청 내용 수정 및 스크립트 삽입: 요청을 보내기 전에 전송 데이터를 수정하거나, 지정한 웹페이지에 원하는 스타일과 스크립트를 자동으로 적용할 수 있습니다.
• 빠른 제어와 히트 로그: 팝업에서 규칙을 바로 켜고 끄며 현재 탭에서 적용된 규칙을 확인하세요. 요청 로그에서 일치 내역을 추적하고 언제든 변경을 되돌릴 수 있습니다.
• 바로 쓰고 안전한 로컬 동작: 자주 쓰는 템플릿, 간편한 가져오기·내보내기, 탭 범위 지정, 다크 모드, 10개 언어 지원. 계정·추적 없이 모든 설정은 브라우저에만 저장됩니다.

문서: https://share-man-man.github.io/req-freedom/
GitHub: https://github.com/share-man-man/req-freedom
```

### Español (es)

```text
Depura, redirige y simula solicitudes web directamente desde tu navegador, sin proxies externos.

ReqFreedom reúne las herramientas esenciales de depuración en un espacio limpio para que pruebes casos límite, resuelvas bloqueos de origen cruzado y avances sin esperar cambios del servidor.

• Bloquear, redirigir y editar URLs: Bloquea solicitudes no deseadas, redirige rutas a tu servidor local, modifica parámetros de la URL o fuerza HTTPS automáticamente.
• Modificar encabezados: Añade, edita o elimina encabezados de solicitud y respuesta en segundos para pruebas de autenticación, caché, acceso entre dominios o vista móvil.
• Simular respuestas y redes lentas: Devuelve estados y respuestas personalizadas, ajusta respuestas reales al vuelo y simula conexiones 3G o velocidades a medida.
• Editar solicitudes e inyectar código: Modifica el contenido de las solicitudes antes de enviarlas o inyecta tus propios estilos y scripts en las páginas que elijas.
• Control al instante y registro: Activa o pausa reglas desde el popup, comprueba qué reglas se aplicaron en la pestaña actual, revisa el registro y deshaz cambios en cualquier momento.
• Listo para usar y privado: Incluye plantillas rápidas, importación y exportación sencillas, alcance por pestañas, modo oscuro y 10 idiomas. Sin cuentas ni rastreo: todo se queda en tu navegador.

Documentación: https://share-man-man.github.io/req-freedom/
GitHub: https://github.com/share-man-man/req-freedom
```

### Français (fr)

```text
Déboguez, redirigez et simulez vos requêtes web directement dans votre navigateur, sans proxy externe.

ReqFreedom regroupe l'essentiel du débogage réseau dans un espace clair pour tester les cas limites, lever les blocages inter-origines et avancer sans attendre le serveur.

• Bloquer, rediriger et modifier les URL : Bloquez certaines requêtes, redirigez une adresse vers votre serveur local, modifiez les paramètres d'URL ou passez automatiquement en HTTPS.
• Modifier les en-têtes : Ajoutez, modifiez ou supprimez des en-têtes de requête et de réponse en quelques secondes pour l'authentification, le cache, le partage inter-origines ou l'affichage mobile.
• Simuler réponses et réseaux lents : Renvoyez des statuts et contenus personnalisés, ajustez une réponse réelle à la volée et simulez une connexion 3G ou un débit sur mesure.
• Réécrire les requêtes et injecter du code : Modifiez le contenu des requêtes avant leur envoi ou injectez vos propres styles et scripts sur les pages ciblées.
• Contrôle immédiat et journal : Activez vos règles depuis le popup, voyez quelles règles se sont déclenchées sur l'onglet actif, consultez le journal et annulez vos changements à tout moment.
• Prêt à l'emploi et privé : Modèles intégrés, import/export simple, ciblage par onglet, mode sombre et 10 langues. Sans compte ni suivi : tout reste localement dans votre navigateur.

Documentation : https://share-man-man.github.io/req-freedom/
GitHub : https://github.com/share-man-man/req-freedom
```

### Deutsch (de)

```text
Webanfragen direkt im Browser debuggen, umleiten und simulieren — ganz ohne externen Proxy.

ReqFreedom bündelt die wichtigsten Werkzeuge für das tägliche Debugging an einem übersichtlichen Ort, damit Sie Fehlerfälle testen und unabhängig vom Backend weiterentwickeln können.

• Blockieren, umleiten & URLs anpassen: Unerwünschte Anfragen blockieren, Endpunkte auf Ihren lokalen Server umleiten, URL-Parameter ändern oder automatisch auf HTTPS wechseln.
• Header bearbeiten: Anfrage- und Antwort-Header in Sekunden hinzufügen, ändern oder entfernen — für Authentifizierung, Cache-Steuerung, Cross-Origin-Tests oder mobile Ansichten.
• Antworten & langsame Netze simulieren: Eigene Statuscodes und Antworten zurückgeben, echte Serverantworten gezielt anpassen und 3G oder eigene Bandbreiten testen.
• Anfragen umschreiben & Code einfügen: Ausgehende Anfragedaten vor dem Senden anpassen oder eigene Stile und Skripte auf passenden Seiten einfügen.
• Sofortige Steuerung & Protokoll: Regeln direkt im Popup ein- oder ausschalten, aktive Treffer pro Tab sehen, Details im Protokoll prüfen und Änderungen jederzeit rückgängig machen.
• Sofort startklar & privat: Mit praktischen Vorlagen, einfachem Import/Export, Tab-Begrenzung, Dark Mode und 10 Sprachen. Ohne Konto, ohne Tracking — alles bleibt lokal im Browser.

Dokumentation: https://share-man-man.github.io/req-freedom/
GitHub: https://github.com/share-man-man/req-freedom
```

### Português (Brasil) (pt-BR)

```text
Depure, redirecione e simule requisições web direto no navegador, sem precisar de proxy externo.

O ReqFreedom reúne as ferramentas essenciais de depuração em um espaço simples para você testar cenários de erro, resolver bloqueios entre domínios e desenvolver sem esperar mudanças no servidor.

• Bloquear, redirecionar e editar URLs: Bloqueie requisições indesejadas, redirecione endereços para seu servidor local, altere parâmetros da URL ou force HTTPS automaticamente.
• Modificar cabeçalhos: Adicione, edite ou remova cabeçalhos de requisição e resposta em segundos para autenticação, controle de cache, testes entre domínios ou visualização móvel.
• Simular respostas e redes lentas: Retorne status e respostas personalizados, ajuste respostas reais na hora e simule conexões 3G ou velocidades sob medida.
• Alterar requisições e injetar código: Edite os dados enviados antes da requisição sair ou injete estilos e scripts personalizados nas páginas escolhidas.
• Controle imediato e registro: Ligue ou desligue regras pelo popup, veja quais regras foram acionadas na aba atual, acompanhe tudo no registro e desfaça alterações quando quiser.
• Pronto para usar e privado: Modelos prontos, importação e exportação fáceis, limitação por aba, modo escuro e 10 idiomas. Sem conta e sem rastreamento: tudo fica apenas no seu navegador.

Documentação: https://share-man-man.github.io/req-freedom/
GitHub: https://github.com/share-man-man/req-freedom
```

### Русский (ru)

```text
Отлаживайте, перенаправляйте и имитируйте веб-запросы прямо в браузере — без внешних прокси.

ReqFreedom собирает все нужные инструменты отладки в одном удобном окне, чтобы вы могли проверять нестандартные сценарии и работать без ожидания изменений на сервере.

• Блокировка, перенаправление и правка URL: Блокируйте лишние запросы, перенаправляйте адреса на локальный сервер, меняйте параметры URL или автоматически переходите на HTTPS.
• Изменение заголовков: За секунды добавляйте, меняйте или удаляйте заголовки запросов и ответов для авторизации, управления кэшем, кросс-доменных проверок и мобильной версии.
• Имитация ответов и медленной сети: Возвращайте собственные статусы и данные, точечно правьте реальные ответы сервера и проверяйте работу на 3G или с заданной скоростью.
• Правка запросов и вставка кода: Изменяйте данные запроса до его отправки или автоматически добавляйте свои стили и скрипты на нужные страницы.
• Быстрое управление и журнал: Включайте и отключайте правила прямо из всплывающего окна, отслеживайте срабатывания на текущей вкладке в журнале и отменяйте изменения в один клик.
• Готов к работе и конфиденциален: Встроенные шаблоны, простой импорт и экспорт, ограничение по вкладкам, тёмная тема и 10 языков. Без аккаунтов и слежки — всё хранится только в вашем браузере.

Документация: https://share-man-man.github.io/req-freedom/
GitHub: https://github.com/share-man-man/req-freedom
```

---

## 二、隐私事项（Privacy practices 标签页，仅英文，供商店审核）

### Single purpose

```text
ReqFreedom is a local browser request debugging tool that lets users block, redirect, throttle, mock, and modify web requests and inject custom styles or scripts on pages they configure.
```

### Permission justification

| 权限 | 审核理由（直接粘贴） |
| --- | --- |
| `storage` | `Saves the user's own rules, groups, enabled state, language, and theme locally, and keeps temporary session hit logs and undo history while the browser is open.` |
| `activeTab` | `Identifies the current tab when the user opens the extension popup so it can show which rules matched on that page and let the user toggle them.` |
| `declarativeNetRequest` | `Applies user-configured network rules (blocking, redirecting, URL updates, and header edits) locally inside Chrome.` |
| `tabGroups` | `Lets users restrict specific debugging rules to selected browser tab groups.` |
| `webRequest` | `Observes matched requests in read-only mode so the popup and Request Hit Log can show which rules fired on the current tab.` |
| `host_permissions` (`<all_urls>`) | `Required because users configure debugging rules for any localhost, staging, or live domain they work on. Rules only apply to addresses explicitly enabled by the user, and no data ever leaves the browser.` |

### Data usage

- **全部不勾选**（不收集、不上传、不共享、不出售任何用户数据）。
- 勾选下方三项合规声明（Certified disclosures）：不出售数据、不用于与核心用途无关的目的、不用于信用评估或贷款。

### Remote code

- **Are you using remote code?** → 选择 **`No, I am not using remote code`**。
- 说明：所有扩展功能代码均随扩展包本地分发；用户自行编写的模拟或注入代码仅在用户本地输入并运行于其配置的页面，不从远程服务器拉取或执行任何代码。
