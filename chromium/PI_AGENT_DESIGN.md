# Pi в Meridian: дизайн

Согласован человеком 2026-11-28 («ок»), включая вопрос из §8. План первой
части — чата в Ask — написан по нему: `chromium/plans/2026-11-28-pi-ask.md`.
Работа идёт по частям в порядке из §5.

Как читать: «[решение пользователя]» — то, что человек выбрал в разговоре;
«[моё решение]» — что я выбрал в дизайне и что человек может отвергнуть при
чтении; «[решение построителя]» — что выбрано при написании плана и вписано
сюда, чтобы текст и план не расходились (с обоснованиями — в плане, «Решения
построителя»); остальное — факты из кода и документации Pi 1.7.0.

---

## 1. Зачем

Сегодня Pi в Meridian — только «Ask-агент, отвечающий текстом»:
`ai/providers.cc:809-816` запускает его с `--mode json --no-session --no-tools
--no-extensions --no-mcp --no-skills --no-prompt-templates --no-themes
--no-context-files --no-approve`. Человек при этом держит в `~/.pi/agent`
расширения, скилы, команды, MCP-серверы и настройки — и хочет, чтобы Pi в
браузере был тем же полноценным агентом, каким в браузере уже есть Claude Code:

1. **Workbench**: Pi запускается как обычный Pi человека (все его скилы,
   настройки, команды, расширения, MCP) плюс браузерные инструменты Meridian
   (33 инструмента через `Meridian --mcp-bridge`), со статусом в Mission
   Control, аккаунтами по spaces, строкой в Connect и восстановлением сессии
   после перезапуска.
2. **Чат в сайдбаре**: Pi как AI в панели Ask (⌘J) — с инструментами, а не
   только текстом; стриминг, карточки вызовов инструментов, выбор модели,
   история переживает перезапуск браузера.
3. **DOM страницы**: Pi читает и меняет DOM страницы — заполняет поля, меняет
   дерево (пример человека: «чтобы в X были переведены ответы на посты»).
4. **Расширение Pi Meridian поставляет сам**, хранит его в сборке и «подсовывает»
   Pi при запуске; конфигурацию Pi человека Meridian не трогает.

RPC, а не ACP: в Pi 1.7.0 нет ACP, остальные harness'ы (t3code, bb, paseo,
 orca) общаются с Pi по RPC — так решил человек.

## 2. Цели, не-цели, анти-цели

### Цели

- **C1. Workbench.** Pi — агент первого класса: строка в лаунчере, запуск с
  браузерными инструментами и всей конфигурацией человека, живой статус в
  Mission Control, аккаунт Pi по space, восстановление сессии, строка «Pi» в
  Settings > AI > Connect.
- **C2. Чат в сайдбаре.** Панель Ask с выбранным Pi работает как настоящая
  сессия Pi: инструменты браузера + обычные инструменты Pi (`read`, `bash`,
  `edit`, `write`) + расширения/скилы/команды/MCP человека; текст стримится,
  вызовы инструментов видны, `extension_ui_request` показывается карточкой,
  модель и уровень мышления выбираются, история переживает перезапуск.
- **C3. DOM.** `run_javascript` умеет выполняться в **основном мире** страницы
  (`world: "main"`): читать и менять переменные страницы, заполнять поля так,
  как ждёт код страницы, вызывать её функции. Подтверждения — те же, что сейчас.
- **C4. «Always on <site>»** для JavaScript — как для загрузки файлов
  (`agent_service.cc:3113-3129`): один раз разрешить на сайте и больше не
  спрашивать.
- **C5. Своя сборка расширения.** Исходник расширения лежит в дереве Chromium,
  встраивается в бинарник (`agent/embed.py`), при запуске пишется в приватный
  временный файл (0600) и передаётся `pi -e <file>`.
- **C6. Тесты** по правилам CLAUDE.md: падают на установленной сборке,
  управляют браузером как человек, каждый новый тест прогоняется 5–8 раз.

### Не-цели (в этой работе)

- Не реализуем свой agent loop / TUI Pi на C++ или TS — Meridian только
  запускает Pi и гоняет JSONL.
- Не ACP.
- Не трогаем `~/.pi/agent/settings.json` (включая `"-builtin:mcp"`),
  `mcp.json`, расширения человека. Единственная запись в конфигурацию Pi —
  явное действие человека в Settings > Connect (`pi mcp add`), как и для
  остальных CLI.
- Не передаём `-e builtin:mcp` — у человека свой `extensions/mcp-manager.ts`;
  двойной менеджер MCP даст двойную команду `/mcp` [решение пользователя].
- Никаких новых DOM-инструментов (`click`/`fill`/`read_dom`): DOM — только через
  `run_javascript` (вариант 1, [решение пользователя]).
- Homelab не трогаем; тестовая модель — `zai/glm-5.3-flash` [решение
  пользователя].
- Второй очередью (не в этой работе): secret guard для Pi, Docker-песочница для
  чата, детект уже запущенного вручную `pi`, сохранённые разговоры в ⌥⌘J Chat
  view через RPC, автодополнение slash-команд Pi в поле ввода.

### Анти-цели (неудача, даже если «работает»)

- Pi работает только после ручной правки конфига человеком.
- Двойная `/mcp` или два MCP-менеджера в одной сессии Pi.
- Тест проходит через `b.eval('handler_.x()')`, а граница
  AppKit ↔ браузер ↔ WebUI сломана (CLAUDE.md §1).
- Изменилось поведение запуска Claude Code, Codex или остальных агентов.
- Meridian что-то записал в папки Pi человека (кроме явного Connect).
- JavaScript в основном мире страницы выполняется без тех же подтверждений,
  что и в изолированном.
- Полная нагрузка на Mac во время сборки (`-j 4`, пока человек за машиной).

## 3. Ограничения

**Pi 1.7.0** (документация:
`~/.pi/agent/install/releases/1.7.0/node_modules/@earendil-works/pi-coding-agent/docs/`):

- RPC: `pi --mode rpc`, строгий JSONL с LF (нельзя `readline`: рвёт на U+2028/
  U+2029); команды с `id` ↔ `response{command,success,data}`; события
  `agent_start/turn_start/message_start/message_update/message_end/turn_end/
  agent_end/agent_settled`, `tool_execution_start/update/end`, `queue_update`,
  `compaction_*`, `auto_retry_*`, `extension_error`; `extension_ui_request`
  (`select|confirm|input|editor` — ждут `extension_ui_response` с тем же `id`;
  `notify|setStatus|setWidget|setTitle|set_editor_text` — fire-and-forget).
- Команды: `prompt` (раскрывает `/skill:name` и prompt-шаблоны), `steer`,
  `follow_up`, `abort`, `new_session`, `get_state`, `get_messages`, `set_model`,
  `get_available_models`, `set_thinking_level`,
  `get_available_thinking_levels`, `compact`, `switch_session`, `get_commands`,
  `set_session_name` и др.
- Флаги: `--session-id <id>` («открывает сессию с таким id в текущей папке или
  создаёт»), `--session-dir <dir>`, `--model`, `--system-prompt`, `-e <file>`,
  `-ne` (отключает *найденные* расширения; явный `-e` грузится), `--agent-dir` /
  `PI_CODING_AGENT_DIR` (переносит папку конфигурации: auth, settings, models,
  mcp.json, sessions).
- Расширения: `export default function (pi) {}`; `pi.registerMcpServer(name,
  {command, args, env, cwd, url, exposure, description})`; события
  `session_start`, `session_info_changed`, `before_agent_start` (`messageType`
  "user" | "custom"), `tool_execution_start/update/end` (`toolName`, `args`,
  `result`, `isError`), `agent_start/agent_end/agent_settled` (`aborted`),
  `ui_prompt_start/ui_prompt_end`, `session_before_compact/session_compact`;
  `ctx.sessionManager.getSessionFile()`; `ctx.ui.*` → в RPC это
  `extension_ui_request`. Расширение исполняется в том же процессе Node, что и
  Pi → может открыть unix socket (`node:net`).
- `pi mcp add <name> --exposure direct -- <cmd> [args]` пишет в
  `~/.pi/agent/mcp.json` (`{"mcpServers": {...}}`); `pi mcp remove <name>`.
- Запуск человека: `~/.local/bin/pi` → `~/.pi/agent/bin/pi` (bash), node в
  `~/.local/share/pi-node`; оба на login PATH.
- Важно: в RPC режиме Pi **не** печатает заголовок `{"type":"session",…}`;
  id и файл сессии даёт `get_state`.

**Meridian** (факты кода, `chrome/browser/meridian/`):

- Workbench: `workbench/agents.h` `LaunchSpec{title, argv, env, cleanup, notes,
  browser_tools}`, `McpBridge{command, args, claude_settings, codex_notify,
  secret_names}`, `MakeLaunchSpec(kind, search_path, shell, bridge)`;
  `agents.cc:48-68` `Agents()` — `struct Agent{id, label, bin, install,
  mcp /*получает bridge*/, extra /*в списке только когда установлен*/}`;
  приватные файлы в `meridian-mcp-*` (0700/0600) через `private_file(prefix,
  DictValue)` (:270-286), попадают в `spec.cleanup`; `MERIDIAN_VAULT_SECRETS`
  → заметка в `spec.notes` для всех, кроме claude.
- Восстановление: `workbench/workbench_handler.cc:2692-2709` — codex `resume
  <id>`, остальные `--resume <id>` (+ `--model`, `--permission-mode` для claude).
- Mission Control: `mission/mission_control.cc:378-384` `kNames` (нет pi);
  `:393-414` токен и сокет дают только claude/codex (`MERIDIAN_MISSION_TOKEN`,
  `MERIDIAN_MISSION_SOCKET`); `:659-704` читает `kind`, `event`, `session_id`,
  `tool`, `summary`, `message`, `error`; ветка claude по именам событий
  `SessionStart/Status/UserPromptSubmit/PreToolUse/PostToolUse/
  PostToolUseFailure/PermissionRequest/Notification/Stop/StopFailure/PreCompact`
  (:741-910), отдельная ветка `kind == "codex"` (:677). Канал
  `mission/event_channel.h`: unix socket в приватной папке, одна JSON-строка на
  строку ≤ 16 КБ, каждая строка `{"v":1,"token":…,…}`. Правила `Summarize()`
  (`mission_hook.cc`): Bash → "$ cmd", Read/Write/Edit → относительный путь,
  `mcp__srv__tool` → "srv › tool".
- Аккаунты: `ai/accounts.h` `AccountVendor{id, label, short_label, var, base,
  sub, markers, login, providers, kinds}`; `AccountEnvForKind(profile, space,
  kind)` даёт переменные окружения для space.
- Connect: `agent/agent_cli.cc:78-86` `KnownClis()` → `{id, label, bin, Args}`;
  `:932` `CliState` читает `mcpServers`; `:1218` `DisconnectAgentCli` → `mcp
  remove`; `settings.ts:25` `ALWAYS_LISTED`.
- Уровни доступа: `prefs.h` `kAgentAccess`, `kAgentAllowJs`, `kAgentUploads`,
  `kAgentUploadSites`; карточка `agent.ts` (`AgentChoice = 'once'|'task'|
  'always'|'deny'`; «always» = доступ уровня full навсегда); mojo
  `AskAgentAction(client, summary, task) => (choice)` (`sidebar.mojom:632`),
  `agent_service.cc:1216-1236`.
- `run_javascript` (`agent/agent_tools.json`, `"access":"js"`): код
  оборачивается в слот `window.__meridianJs['N']` (`agent_service.cc:3502-3520`),
  результат `JSON.parse(JSON.stringify(v))`, ошибка `String(e.message)`, дедлайн
  30 с, сначала как выражение, потом как тело функции; выполняется
  `ExecuteJavaScriptInIsolatedWorld(…, ISOLATED_WORLD_ID_CHROME_INTERNAL)`
  (:1273). CDP-клиенты уже есть: `PageInput` (:425), `FileInputSetter` (:283) —
  `content::DevToolsAgentHostClient` + `DevToolsAgentHost::GetOrCreateFor`.
- Процессы: `ai/process_runner.h` `ProcessSpec{argv (argv[0] абсолютный), env
  (целиком), cwd, stdin_text, timeout, max_output}`, `RunProcess` (до конца,
  своя process group), `FindProgram`, `LoginEnvironment()`, `SensitivePaths`.
- Встраивание: `agent/embed.py` → `agent_embed.h` (`BUILD.gn:250
  action("agent_embed")`).
- Ask: `AiService::Chat` (`ai_service.cc:1067`) → `ApiChat` (ключ Anthropic,
  цикл инструментов) или `LocalChat` (:1241); `Request{…, page_url, page_title,
  page_text, mode "chat"|"ask", use_tools, provider, system, space_id}`; текст
  страницы оборачивается в `<current_page url=… title=…>` (:1262-1270); события
  "text"/"tool"/"done"/"error"/"session"; mojo `AiChat`, `AiChatWith`,
  `OnAiEvent(session_id, type, text)` (`sidebar.mojom:616,916,919`), `AskAiConsent`
  (:609). UI `webui_browser/meridian/ask.ts`: `Message{role, text, tools[],
  error, working, …}`, `AiChoice`, селектор модели `select.model[data-id="pi"]`
  уже есть (модели текстового пути — `--list-models`).
- Тесты: `chromium/tests/run.sh` (`node ./*.test.mjs`, node v26), стенд-ины
  `stand_in.mjs` (`standIn(dir, 'pi', js)` уже используется в
  `providers.test.mjs:406,520`); CDP-тесты клавиатуры — `handler_.testKeyPress`.
  Дерево Chromium: `CHROMIUM_DIR` или `~/repos/chromium` (`build.sh:5`).

**Процесс**: баг → падающий тест на установленной сборке (`MERIDIAN_APP=
/Applications/Meridian.app/Contents/MacOS/Meridian`); матрица стартовых
состояний (фокус в странице/в UI, загрузка/загружено, пустой/с текстом ввод,
main/другой profile, окно/full screen, второй раз, после рестарта); флейк =
баг; сборка `autoninja -C out/Release -j 4`; никогда `open -a`; патчи 1000+,
экспорт `chromium/export.sh`.

## 4. Рассмотренные подходы

### 4.1 Как Meridian разговаривает с Pi в сайдбаре

| | Что | Цена |
|---|---|---|
| **A. RPC-хост** (выбран [решение пользователя]) | Тонкая релея на C++ (`pi --mode rpc`, `Send(line)`/`OnLine(line)`/`OnExit`) + чистый TS-модуль протокола в WebUI (без Lit/mojo, тестируется node; свои типы записей по документации 1.7.0 — [решение построителя], 2.3) | C++ почти ничего не знает о протоколе; вся логика — в TS с node-тестами |
| B. Полный хост на C++ | Разбор всех записей на C++, события в UI как сегодня `OnAiEvent` | Протокол Pi, переписанный вручную на C++, без типов; каждая новая запись — mojo-метод; не тестируется без сборки |
| C. Node-harness в комплекте | Meridian кладёт node + скрипт-обёртку | Нарушает принцип «no Node.js, no helper process» (PLAN.md); ещё одна сущность для сборки и обновления |
| D. ACP | — | В Pi 1.7.0 нет; не рассматриваем |

Релея C++ остаётся «глупой трубой» по строкам: протокол (фрейминг, корреляция
`id`, разбор событий) живёт в TS с node-тестами. Mojo-методы `PiSession*`
передают строки, не события; единственное исключение — ход разговора через
готовый `AiChatWith`, чтобы согласие, страница и аккаунт space работали как у
остальных агентов (2.2).

### 4.2 Как Meridian передаёт Pi своё расширение

| | Что | Цена |
|---|---|---|
| **A. Исходник в дереве, встраивается, пишется в приватный temp-файл, `pi -e <file>`** (выбран [решение пользователя]) | Один источник в `chrome/browser/meridian/agent/pi_extension.ts`, `kPiExtensionTs` в `agent_embed.h`, файл 0600 в `cleanup` | Файл появляется на диске на время сессии — как `mcp.json` для Claude Code |
| B. Файл в бандле (`Contents/Resources/`) | Проще писать | Нет на Windows без дополнительных правил; ресурсы уже идут через `embed.py`; не участвует в проверках `agent_embed` |
| C. `pi mcp add` в конфиг человека при каждом запуске | Ничего не нужно поставлять | Пишет в конфиг человека, остаётся мусор, конфликтует с уже существующей записью |
| D. `-e builtin:mcp` + env | Встроенный менеджер | Отвергнуто человеком: свой `mcp-manager.ts`, двойная `/mcp` |

### 4.3 Как Pi работает с DOM

| | Что | Цена |
|---|---|---|
| **1. Только `run_javascript` + `world: "main"` + «Always on <site>»** (выбран [решение пользователя]) | Один инструмент, одна карточка подтверждения, модель уже умеет JS | Модель пишет JS сама |
| 2. Новые инструменты `click`/`fill`/`read_dom` | Явные действия | Ещё инструменты, ещё поверхности подтверждений; `click`/`type_text`/`get_interactive_elements` уже есть для простых случаев |
| 3. Инструменты через CDP Input | — | Не DOM, а события ввода; уже есть (`PageInput`) |

### 4.4 Как выполнить JS в основном мире

| | Что | Цена |
|---|---|---|
| **A. CDP `Runtime.evaluate`** (выбран) | `content::DevToolsAgentHost::GetOrCreateFor(contents)` + клиент как `PageInput`; `awaitPromise`, `returnByValue` | Ещё один маленький CDP-клиент по образцу |
| B. `RenderFrameHost::ExecuteJavaScript` | Просто | Только для chrome:// (`render_frame_host.h:636`) — нельзя |
| C. Инъекция скрипта в основной мир при загрузке каждой страницы | — | Выполняется на каждой странице всегда; нужно `WorldId` и регистрация до загрузки; не нужно для «по вызову» |

## 5. Как устроено, часть за частью

### Часть 1 — Workbench: Pi как агент первого класса

**1.1 Лаунчер.** `Agents()` += `{"pi", "Pi", "pi", <установка как в
`providers.cc:152`: `npm install -g --ignore-scripts @earendil-works/pi-coding-agent`>, mcp = true, extra = false}`.
`extra = false` — Pi в списке всегда, как Claude Code, Codex и Gemini, с
подсказкой по установке [моё решение].

**1.2 LaunchSpec для `pi`** (`MakeLaunchSpec`, ветка `kind == "pi"`):

- `argv = [<pi>, "-e", <приватный файл pi-<rand>.ts>]` — содержимое
  `kPiExtensionTs` (из `agent_embed.h`); нужен текстовый вариант `private_file`
  (`private_text(prefix, text)`), тот же каталог `meridian-mcp-*`, 0600, в
  `cleanup`.
- `env`:
  - `MERIDIAN_MCP_COMMAND` = `bridge.command`;
  - `MERIDIAN_MCP_ARGS` = JSON-массив строк из `bridge.args`;
  - `MERIDIAN_MISSION_TOKEN`, `MERIDIAN_MISSION_SOCKET` — из
    `RegisterTerminal` (см. 1.4);
  - `PI_CODING_AGENT_DIR` — из `AccountEnvForKind(profile, space, "pi")`, если
    для space выбран аккаунт Pi (1.5);
  - `MERIDIAN_VAULT_SECRETS` → заметка в `spec.notes` (как для остальных
    не-claude агентов). `--append-system-prompt` у Pi есть (`cli.md`; чат в
    2.2 им и пользуется), но заметка в `notes` остаётся, единообразно с
    остальными агентами Workbench [решение построителя].
- **Никаких** `--no-*`, `-ne`, `-e builtin:mcp`: грузится всё, что грузится у
  человека.
- `browser_tools = true`.
- Восстановление после рестарта/краша: `argv` += `--session <id>` (id берётся
  из события Status расширения, 1.4) — ветка в `workbench_handler.cc:2692-2709`
  рядом с codex `resume <id>` / claude `--resume <id>`.

**1.3 Расширение `chrome/browser/meridian/agent/pi_extension.ts`** (~100 строк,
TS с erasable-синтаксисом, импорты только `node:net`, `node:fs`, `node:path`):

- Читает `MERIDIAN_MCP_COMMAND`, `MERIDIAN_MCP_ARGS` (JSON-массив). Если обе
  есть — `pi.registerMcpServer("meridian", {command, args, exposure:
  "direct", description: "Meridian browser: tabs, pages, clicks, typing,
  screenshots, JavaScript."})`. `direct` — инструменты в контексте, как у
  Claude Code; человек это подтвердил в пробе (`mcp__meridian__list_tabs`
  работал end-to-end с реальной конфигурацией).
Если сервер `meridian` уже зарегистрирован (человек сделал Connect, 1.6) —
  поведение описано ниже («Дубль имени»).
- Репортер Mission Control, когда есть `MERIDIAN_MISSION_SOCKET` + `TOKEN`:
  одно соединение `net.createConnection(socket)`, переподключение с откатом
  100 мс → 2 с, очередь до 200 строк пока нет соединения (дальше — бросаем);
  каждая строка — JSON + `\n`, формат канала: `{"v":1,"token":…,"kind":"pi",
  "event":…}`. События расширения → события в **форме Claude** (чтобы
  `mission_control.cc` пошёл по ветке claude, 1.4):

  | Pi | Что шлём |
  |---|---|
  | `session_start` | `event:"SessionStart"`, `session_id` (из `ctx.sessionManager`), `cwd_name` |
  | `session_info_changed`, `before_agent_start` | `event:"Status"`, `session_id`, `session_name`, `model`, `model_id` |
  | `before_agent_start` с `messageType === "user"` | `event:"UserPromptSubmit"` |
  | `tool_execution_start` | `event:"PreToolUse"`, `tool: toolName`, `tool_use_id: toolCallId`, `summary`: правила `Summarize()` из `mission_hook.cc`, перенесённые в TS (Bash → "$ cmd", read/write/edit → путь, `mcp__meridian__click` → "meridian › click" + ключевой аргумент) |
  | `tool_execution_end` | `event:"PostToolUse"`, `tool`, `tool_use_id`; при `isError` — `event:"PostToolUseFailure"`, `tool`, `tool_use_id`, `error: true`, `message:` текст ошибки ≤ 160. [решение построителя, ревью: `mission_control.cc:778-788` закрывает запись лога только по `tool_use_id`/`tool` и считает ошибку только по `error` — без них провал инструмента невидим] |
  | `agent_settled` | `event:"Stop"`; при `aborted` — `message:"Stopped"` |
  | `ui_prompt_start` / `ui_prompt_end` | `event:"Notification"`, `notification_type:"elicitation_dialog"`, `message: title` / ничего (следующее событие обновит статус). [решение построителя: вопрос расширения — не запрос права; `PermissionRequest` дал бы «Needs permission» (`mission_control.cc:826-829`), а `Notification` с `elicitation_dialog` показывает заголовок вопроса или «Waiting for you» (`:830-836`)] |
  | `session_before_compact` | `event:"PreCompact"` |

- Всё, что не перечислено, не шлём. Ошибки расширения не роняют Pi: репортер
  молчит, если окружения нет (ручной `pi` в терминале без Workbench).
- Дубль имени: по исходникам 1.7.0 `registerMcpServer` с существующим именем
  заменяет запись, а запись из `mcp.json` имеет приоритет — после Connect
  (1.6) останется запись человека, которая ведёт на тот же `Meridian
  --mcp-bridge`. Это допустимо; ничего проверять не нужно.

**1.4 Mission Control.** `kNames` += `{"pi", "Pi"}`; токен и сокет — для
`kind == "pi"` тоже (`mission_control.cc:393`); текст «Running · no live
status» для pi не ставится. В `HandleEvent` `kind == "pi"` идёт по ветке claude
(события приходят в форме Claude, 1.3) — `node.source`/`label` показывают Pi;
строитель проверяет места, где ветка завязана на `source == "claude"`
(`mission_control.cc:587, 762, 876`: ожидание человека, субагенты). В плане
чата решено: `:587` → `source == "claude" || source == "pi"`; `:762` и `:876`
(субагенты) план не трогает — в маппинге 1.3 субагентов нет; токен и сокет —
для `kind == "pi"` тоже. `mission_control_unittest.cc` не появляется: у
`MissionControl` нет юнит-инфраструктуры (нужен `Profile`), узел Pi проверяет
CDP-тест [решение построителя].
`session_id` сохраняется в `usage.dict` как у codex, чтобы Workbench знал, что
восстанавливать. `ClaudeHookSettings()` для Pi не нужен: расширение пишет в
сокет само.

**1.5 Аккаунты.** `AccountVendors()` += `{"pi", "Pi", "Pi",
"PI_CODING_AGENT_DIR", ".pi/agent", "", {"settings.json", "auth.json",
"sessions"}, "pi", {"pi"}, {"pi"}}`: переменная — `PI_CODING_AGENT_DIR`
(документированный переключатель Pi), папка `~/.pi/agent` (или другая, если
переменная уже указывает туда — правило «Default» из `accounts.h:70-77` действует
как есть), маркеры — имена, которые есть у любой папки конфигурации Pi и
которые никогда не открываются. `login` = `pi` (вход — в TUI Pi). `providers`
= `{"pi"}` (Ask-провайдер), `kinds` = `{"pi"}` (терминал Workbench и, позже,
чат). Инструмент `list_ai_accounts` подхватит Pi автоматически
(`agent_service.cc:3415`).

**1.6 Connect.** `KnownClis()` += `{"pi", "Pi", "pi", &PiArgs}`;
`PiArgs(program) = {"mcp", "add", "meridian", "--exposure", "direct", "--",
program, "--mcp-bridge"}`; отключение — `{"mcp", "remove", "meridian"}`;
`CliState` читает `mcpServers` в `~/.pi/agent/mcp.json` как есть. Settings:
`ALWAYS_LISTED` += `'pi'` [моё решение — это главный агент человека], в
`RESTART_TO_USE` не входит (Pi читает конфиг в каждой новой сессии).

**1.7 Мелочи.** `setup_profile.cc:144` — первый запуск находит `.pi/agent/
auth.json` (онбординг показывает «Pi найден») [моё решение]. `README.md:29,39`
— Pi больше не «text only»: есть браузерные инструменты из Workbench.

### Часть 2 — Чат в сайдбаре по RPC

**2.1 Релея C++ `ai/jsonl_process.{h,cc}`** — долгоживущий процесс с JSONL:

```cpp
class JsonlProcess {
  using OnLine = base::RepeatingCallback<void(std::string line)>;
  using OnExit = base::OnceCallback<void(int code, std::string stderr_tail)>;
  static std::unique_ptr<JsonlProcess> Start(const ProcessSpec& spec,
                                             OnLine, OnExit);
  bool Send(std::string line);   // добавляет \n; false, когда процесс уже ушёл
  void Stop();                   // SIGTERM группе, SIGKILL через 2 с
  ~JsonlProcess();               // Stop()
};
```

- Запуск `base::LaunchProcess` с каналами stdin/stdout/stderr (`file_actions`),
  своя process group — как `RunProcess`; `argv[0]` абсолютный (`FindProgram`),
  окружение целиком (`LoginEnvironment()` минус `SensitivePaths`, `cwd`).
- Читатель — как `RunProcess` (`process_runner.cc:69-224`): задача `MAY_BLOCK`
  на thread pool, `poll` с тиком 100 мс; строки режутся **только** по `\n`
  (`\r` перед ним убирается, U+2028/U+2029 внутри строки остаются), каждая
  готовая строка уходит `PostTask` на последовательность, с которой вызван
  `Start` (weak ptr); последняя строка без `\n` доставляется на EOF; EOF →
  `waitpid` → `OnExit(code, stderr_tail)` (первые 8 КБ stderr).
- `Send` — на последовательности создателя: дописывает в очередь под замком,
  читатель пишет её, когда приходит `POLLOUT` (тик 100 мс ограничивает
  ожидание); Pi уважает backpressure, строки команды маленькие.
- Windows: `Start` возвращает `nullptr`, `PiSessionOpen` отвечает `false` («Pi
  in the sidebar is macOS only for now») — `RunProcess` там тоже нет
  (`process_runner.cc` под `#if !BUILDFLAG(IS_WIN)`) [решение построителя].
- Юнит-тест `ai/jsonl_process_unittest.cc`: `/bin/cat` эхо; `sh -c` с
  разорванной последней строкой без `\n`; код возврата; `Stop()` убивает
  `sleep 100`.

**2.2 Mojo** (`sidebar.mojom`, интерфейс страницы ← браузер):

```
// SidebarHandler (страница → браузер)
PiSessionOpen() => (bool ok, string error);
PiSessionSend(string line);
// SidebarPage (браузер → страница)
OnPiSessionLine(string line);
OnPiSessionExit(int code, string stderr_tail);
```

[решение построителя] Разговор один на профиль (ниже), поэтому страница не
передаёт идентификатор: `chat_id` живёт в prefs на стороне браузера, а
`PiSessionClose` не нужен — процесс закрывается вместе с профилем. Ход
разговора идёт не через `PiSessionSend`, а через существующий `AiChatWith`:
согласие (`AskAiConsent`), текст страницы, аккаунт space и Mission Control уже
стоят на этом пути. `AiService::Chat` при `provider == "pi"`, `mode == "chat"`
и пустом `system` передаёт готовое сообщение в `PiSessions::Chat(space_id,
PageContext(request, 60000) + request.text, events)`, а тот шлёт команду
`prompt`; `AiService::Stop` → `PiSessions::Stop()` (`abort`). `PageContext(
request, limit)` — общий сборщик блока `<current_page …>` для `LocalChat` и
Pi (один сборщик промпта, два бэкенда). `PiSessionSend` — для остальных
команд (`get_state`, `get_messages`, `set_model`, `new_session`,
`extension_ui_response`, `get_available_models`…). `GetAiStatus()` получает
третье поле `provider` — по нему панель выбирает бэкенд, когда провайдер задан
в настройках, а не в выборе пользователя (`picked_`). Бусты и предложение
настройки (запрос с `system`) остаются на текстовом пути.

Браузерная часть — `ai/pi_sessions.{h,cc}` (`PiSessions`, владеет `AiService`;
mojo через `SidebarHandler` → `page_`).

**Жизненный цикл разговора** [решение пользователя: один разговор на профиль —
подтверждено при согласовании, §8]:

- **Один разговор Pi на профиль**: `chat_id` — UUID в prefs
  (`meridian.pi_chat_id`), создаётся при первом использовании; оба окна
  показывают один разговор. «По разговору на окно» потребовало бы хранить id
  чата в восстановлении окна (как `kWorkbenchClaudeSessions`) — отложено.
- Текущий `sessionId` хранится в prefs (`meridian.pi_chat_session_id`):
  браузер сам шлёт `get_state` после старта и пишет `data.sessionId` из
  каждого пересланного ответа `get_state`; после «New chat» страница шлёт
  `new_session`, затем `get_state` — prefs обновляются тем же путём.
- `PiSessionOpen()` — без параметров [решение построителя]: если
  `pi_chat_session_id` задан — `--session <id>` (открывает её), иначе
  `--session-id <chat_id>` (создаёт). Так «New chat» + перезапуск возвращает
  **новый** разговор, а не первый. Модель — из Settings > AI (`kAiModels
  ["pi"]`), панель меняет её через `set_model` + `SetCloudModel('pi', …)`.
  Аккаунт — тот, что выбрал space, отправивший сообщение (`AiChatWith` несёт
  `space_id`); если Pi уже работает с аккаунтом другого space — `Stop()`, затем
  запуск на той же сессии (`kPiChatSessionId`): разговор продолжается, аккаунт
  — выбранный space.
- «New chat» → `new_session`, затем `get_state` → новый `sessionId` в prefs;
  старые файлы сессий остаются в папке чата (как сессии Pi и живут) и умирают
  вместе с профилем. Отдельного «удалить разговор» в v1 нет (в ⌘J его нет и
  сегодня).
- Процесс живёт, пока живёт профиль (деструктор `PiSessions` → `Stop()`; при
  `new_session` он не перезапускается); при закрытии панели он **не**
  останавливается (узел Mission Control «waiting for you» + toast, если
  расширение спрашивает).
- При запуске (`PiSessions::Open(space_id)`, MAY_BLOCK-задача: `LoginEnvironment`
  блокирует первый раз, временные файлы, `LaunchProcess`):

- папка чата `<папка профиля>/Pi Chats/<chat_id>/` (0700), `cwd` процесса;
  живёт до удаления профиля (старые сессии после «New chat» остаются в ней
  как обычные сессии Pi);
- `argv = [<pi>, "--mode", "rpc", "-e", <приватный pi-<rand>.ts>,
  "--session-dir", <папка чата>/sessions]` + `--session <id>` или
  `--session-id <chat_id>` (правило выше) + `--model <id>`, когда модель
  выбрана в Settings > AI (`kAiModels["pi"]`, как у текстового пути). Никаких
  `--no-*`, `-ne`, `builtin:mcp`.
- System prompt: **не** `--system-prompt` (он заменил бы собственный промпт
  агента Pi и превратил бы сессию в текстового ассистента), а
  `--append-system-prompt` с короткой преамбулой Meridian: «ты работаешь в
  сайдбаре Meridian; контекст страницы приложен к сообщению хода; браузерные
  инструменты — `mcp__meridian__*`; для DOM страницы используй
  `run_javascript`» [моё решение]; точный английский текст — в плане, задача 5.
- `env`: логин-окружение + `PI_CODING_AGENT_DIR` (аккаунт Pi этого space,
  1.5) + `MERIDIAN_MCP_COMMAND`/`MERIDIAN_MCP_ARGS` (`["--mcp-bridge",
  "--user-data-dir=<родитель папки профиля>"]`, как `workbench_handler.cc:
  2601-2604`) + `MERIDIAN_MISSION_TOKEN`/`MERIDIAN_MISSION_SOCKET` из
  `RegisterTerminal("pi", "Sidebar chat", /*owner_tab=*/0)` — тот же узел
  Mission Control, что у терминала; файл расширения и MCP-окружение —
  приватные помощники `ai/pi_sessions.cc` [решение построителя: `ai_providers`
  не может зависеть от `workbench_core`, зависимость обратная; план Workbench
  (часть 1) поднимет их в `workbench/agents.{h,cc}`, когда они понадобятся
  обоим];
- согласие на онлайн-AI (`AskAiConsent` → "pi") — до первого запуска в профиле;
  уровень доступа из Settings > AI применяется мостом к каждому вызову
  `mcp__meridian__*`, как сегодня.

**2.3 Протокол на TS** — `webui_browser/meridian/pi_rpc.ts` (чистый модуль: без
Lit, mojo, DOM) со **своими** типами записей протокола 1.7.0
(`AgentSessionEvent`, `RpcCommand`, `ExtensionUiRequest`… — по документации)
[решение построителя: vendored `.d.ts` из SDK не собрать одним файлом —
`dist/modes/rpc/rpc-types.d.ts` импортирует пять модулей SDK; скрипта обновления
типов и шага в `chromium-checks.yml` нет; реальную проверку протокола даёт
opt-in тест с настоящим Pi, 2.5]. Класс `PiRpc`:

- `PiRpc`: `constructor(send)`, `feed(chunk)` (stdout как приходит), `command(
  type, params) → Promise<data>` — корреляция по `id`, reject с текстом ошибки
  при `success:false`; `failAll(error)`, когда Pi ушёл; `onState(handler)` и
  `state()` — после каждой записи [точные имена — решение построителя];
- фрейминг `splitLines(buffer)` — только `\n`, `\r` убирается, U+2028/2029
  внутри строк не рвут; не-JSON строка — в лог, не исключение;
- `reduce(state, record)` → `PiChatState{status 'opening'|'idle'|'working'|
  'waiting'|'compacting'|'exited', messages: PiChatMessage{role, text,
  thinking, tools: PiToolCall[], error}[], request: PiRequest|null (вопрос
  расширения), state: PiState{sessionId, sessionFile, model, models,
  thinkingLevel, thinkingLevels, isStreaming, isCompacting}, working, error,
  notice}` — по правилу «Reconstruct streaming messages» из `json.md`
  (`message_start/update/end`, `assistantMessageEvent`: `text_delta`,
  `thinking_delta`, `toolcall_*`); `displayText(content)` убирает блок
  `<current_page>` из сообщения пользователя в панели, `summarizeTool(name,
  args, cwd)` — те же правила, что `Summarize()` в `mission_hook.cc`.

Синтаксис `pi_rpc.ts` и `pi_extension.ts` (1.3) — только erasable (без `enum`,
namespace, parameter properties), чтобы node ≥ 22 с type stripping импортировал
их напрямую в `chromium/tests/pi_rpc.test.mjs` и `pi_extension.test.mjs` (чистые
node-тесты без браузера: фрейминг, корреляция, reducer на записях из
документации Pi; маппинг событий с фейковым `pi` и локальным сокетом).

**2.4 Интеграция в панель.** В `chat_backend.ts` появляется интерфейс
`ChatBackend` (`send(text, withPage)`, `stop()`, `reset()`); существующий
mojo-бэкенд (`AiChat`/`AiChatWith`/`AiStop`/`AiReset` → `OnAiEvent`) становится
`MojoChatBackend`, новый `PiChatBackend` (`pi_chat_backend.ts`: ход — те же
`AiChatWith`/`AiStop`/`AiReset`, остальные команды — mojo `PiSession*`,
протокол — `PiRpc`). Панель идёт через `PiChatBackend`, когда `picked_ ===
'pi'` или `GetAiStatus().provider === 'pi'` [моё решение: та же Ask-панель, а
не вторая панель — «indistinguishable from Arc»]; сообщения приходят из потока
(`message_*`) и `get_messages`, а не из локальной отправки. ⌘T (command bar)
остаётся на текстовом пути Pi (одноразовый быстрый ответ без инструментов —
для этого `--no-tools` и был; критерий в C++ — `mode == "chat"` и пустой
`system`). ⌥⌘J Chat view в этой работе остаётся на текстовом пути для Pi (у
его сохранённых разговоров пока нет модели «папка + сессия») — первый
follow-up. Строки нового UI — литералы в существующем стиле, пока слоя i18n
нет (§5b).

- Стриминг текста → `Message.text`; `working: 'Reading the page'` пока идёт
  инструмент; `tool_execution_start/end` → `Message.tools` ("meridian ›
  list_tabs"); `agent_settled` → готово; `extension_error`/`OnPiSessionExit` →
  `Message.error` с понятным текстом («Pi остановился (код N): хвост stderr»).
- `extension_ui_request`: `select`/`confirm`/`input`/`editor` → карточка в
  панели (по образцу очереди карточек `agent.ts`); ответ — `extension_ui_response
  {id, value|confirmed|cancelled}` через `PiSessionSend`; `notify` → строка в
  панели; `setStatus` → `working:`; `setWidget`/`setTitle`/`set_editor_text` в
  v1 игнорируются. Запрос при закрытой панели стоит в очереди; узел Mission
  Control показывает «waiting for you» + toast.
- Модель и уровень мышления — компактное меню в шапке панели («model ·
  thinking», как `/model` в TUI Pi): `get_available_models` → список;
  `set_model` при смене; `get_available_thinking_levels`/
  `set_thinking_level` — только если у модели больше одного уровня. Сегодня
  селектора модели в панели нет (он в Settings, `settings.html.ts:491`) — это
  новый небольшой UI [моё решение].
- Контекст страницы (`with_page`): URL, заголовок и текст страницы идут в
  сообщение этого хода как блок `<current_page …>` — собирает C++ тем же
  кодом, что и текстовый путь (`ai_service.cc:1262-1270`; один сборщик
  промпта, два бэкенда).
- Slash-команды и скилы человека проходят как есть (`prompt` их раскрывает);
  автодополнение по `get_commands` — не в v1.
- «New chat» → команда `new_session` (процесс живёт, папка та же; `sessionId`
  обновляется в prefs — см. жизненный цикл в 2.2).
- Инструменты Pi в чате — **полные**: браузерные + `read`/`bash`/`edit`/`write`
  + всё, что грузит Pi человека. `bash` не песочен в папку чата — так же, как
  Claude Code в Workbench [моё решение; человек не возражал]. Docker — второй
  очередью.

**2.5 Тесты части 2.**

- Изоляция от `~/.pi/agent` человека (CLAUDE.md §7): все тесты `run.sh` гоняют
  Pi с `PI_CODING_AGENT_DIR` = fixture-папка (пустой `settings.json` без
  расширений, `models.json`) — через аккаунт Pi в space теста; расширения и
  MCP-серверы человека не грузятся. Стенд-ин `pi` (RPC-записи из документации
  по строкам; читает `-e <file>` и env) — для всего, что не требует модели:
  открытие, стриминг, карточки (в т.ч. `extension_ui_request` — стенд-ин сам
  печатает запись; project-расширения в cwd не годятся: в RPC без `--approve`
  они пропускаются до trust), `OnPiSessionExit` при падении, `new_session` и
  восстановление `--session <id>`.
- Реальная модель — отдельный opt-in тест в том же файле: `MERIDIAN_REAL_PI=1`
  (по образцу `MERIDIAN_REAL_DELTA` в `update_delta.test.mjs:203`), с реальным
  `~/.pi/agent` человека и `--model zai/glm-5.3-flash`: ⌘J → выбрать Pi → «what
  tabs are open?» → Pi вызывает `mcp__meridian__list_tabs` → в ответе
  названия вкладок; карточка инструмента видна; перезапуск браузера с тем же
  профилем → история на месте. В `run.sh` без переменной — skipped.
- Юнит и node-тесты: `jsonl_process_unittest.cc` (2.1); `pi_rpc.test.mjs`
  (2.3); `pi_extension.test.mjs` (1.3: MCP-сервер, маппинг событий → Mission
  Control с фейковым `pi` и локальным сокетом). Узел Pi в Mission Control
  проверяет CDP-тест `pi_chat.test.mjs`: `mission_control_unittest.cc` не
  появляется — у `MissionControl` нет юнит-инфраструктуры (нужен `Profile`)
  [решение построителя].

### Часть 3 — «Always on <site>» для JavaScript

- `prefs::kAgentJsSites` (`meridian.agent_js_sites`, список host'ов) +
  регистрация в `prefs.cc`.
- `AgentChoice` += `'site'`; карточка `agent.ts` получает четвёртую кнопку
  «Always on <host>», когда у запроса есть `site`; mojo `AskAgentAction(client,
  summary, task, site)`; `sidebar_handler.cc:1384` передаёт; в
  `agent_service.cc:1216-1236` `choice == "site"` → host в `kAgentJsSites` и
  этот вызов разрешён (как «once»).
- До показа карточки (там же, где проверяется `task_grants_`): host в
  `kAgentJsSites` → выполнить без вопроса (правило `kAgentUploadSites`,
  `agent_service.cc:3113`). Host — host URL вкладки в момент вызова; после
  ответа — `StillOnSameDocument()`, как сейчас.
- Только для вызовов `run_javascript` (access "js"); остальные инструменты —
  без изменений.
- Settings > AI: список сайтов для JS по образцу `agentUploadSites`
  (`settings.ts:1088`, `settings.html.ts:845`).
- Тест: расширение `agent_tools.test.mjs` — первый вызов JS на host A →
  карточка с «Always on A»; нажать → второй вызов без карточки; вызов на host B
  → карточка.

### Часть 4 — `world: "main"`

- `agent_tools.json`, `run_javascript` += `"world": {"type":"string",
  "enum":["isolated","main"], "default":"isolated", "description": …}`;
  описание инструмента: isolated — DOM без переменных страницы; main —
  собственный контекст страницы: читать/менять её переменные, заполнять поля
  так, как ждёт код страницы (`el.value = …; el.dispatchEvent(new
  Event('input', {bubbles:true}))`), вызывать её функции; страница может
  наблюдать и подделывать результат — проверяй чтением обратно.
- C++: `world == "main"` → `MainWorldJavaScript::Run(contents, code, done)` —
  `content::DevToolsAgentHostClient` по образцу `PageInput` (:425):
  `Runtime.evaluate {expression: <wrap_main(code)>, awaitPromise: true,
  returnByValue: true, userGesture: false}`. `wrap_main()` — та же обёртка, что
  `wrap()` в изолированном пути (:3502-3520: слот, `JSON.parse(JSON.stringify)`,
  `String(e.message)`, сначала выражение, потом тело функции), но
  **возвращающая промис** (слотовая `wrap()` возвращает `true` сразу — с
  `awaitPromise` это дало бы `true` вместо результата). Ответ
  `result.result.value` — `{done, value|error}`; при SyntaxError — вторая
  попытка с телом функции. Один дедлайн — **30 с**, как у изолированного пути
  (:3511): CDP-`timeout` 30000, если параметр есть в `CHROMIUM_REVISION`
  (строитель проверяет), плюс свой таймер на 30 с. Лимиты длины выражения и
  результата — те же, что у изолированного пути. `userGesture: false` —
  страница не получает прав «от жеста» (popups/fullscreen) от вызова агента
  [моё решение].
- Подтверждения и уровень доступа — без изменений: та же карточка, в summary
  сказано «в собственном контексте страницы», когда `world: main`.

**Тест** (расширение `agent_tools.test.mjs`): страница с `window.__secret = 42`,
полем и слушателем `input`, который пишет в `#out`; isolated → `window.__secret`
undefined; main → 42; main заполняет поле → `#out` показывает введённое; `throw`
→ текст ошибки инструмента содержит сообщение.

### Часть 5 — Сборка, патчи, порядок

- `BUILD.gn`: `agent_embed` += `kPiExtensionTs=agent/pi_extension.ts`; новые
  файлы в соответствующих `sources`.
- Порядок работ и патчей (каждая часть — свой патч 1000+N в `chromium/patches/`,
  экспорт `chromium/export.sh`) [решение пользователя, 2026-11-28: «давай
  начнем с ask, чтобы он полноценно работал с сайтами»; «i18n его же пока не
  трогаем»]: **чат в Ask (часть 2 + то из части 1, на чём он стоит: 1.3
  расширение, 1.4 Mission Control, 1.5 аккаунты) → Workbench (1.1, 1.2, 1.6,
  1.7) → «Always on <site>» (часть 3) → `world: main` (часть 4)**; слой i18n
  (`I18N_DESIGN.md`) — отдельная работа позже, не между ними. План первой
  части — `chromium/plans/2026-11-28-pi-ask.md` (патчи 1006–1017, по задаче
  и её ревью-правкам); план Workbench допишет 1.1, 1.2, 1.6, 1.7 и поднимет общие помощники
  (2.2) в `workbench/agents.{h,cc}`. Сборка `autoninja -C
  out/Release -j 4 …`, пока человек за машиной; после каждой части —
  `chromium/tests/run.sh`, затем `package.sh` и прогон затронутых тестов на
  упакованном приложении.

### Часть 5b — Строки нового UI

Для чата в Ask (часть 2) — исключение [решение пользователя: i18n пока не
трогаем]: его новые строки — литералы в существующем стиле (английский), как
весь UI сегодня; когда слой i18n (`I18N_DESIGN.md`) будет построен, его план
переведёт и эти строки на `t()`. Для остальных частей правило остаётся: ни
одна строка не пишется в шаблон литералом, всё через `t()`.

### Часть 6 — Что осталось строителю

Всё, что здесь перечислено для части 2 (чат), решено в плане
`chromium/plans/2026-11-28-pi-ask.md` (интерфейсы задач 1–6) и вписано выше
как [решение построителя]; для частей 1, 3 и 4 остаётся как написано.

- Точные имена файлов/классов сверх названных; как `ask.ts` рефакторится под
  `ChatBackend` (форма интерфейса — на усмотрение, контракт из 2.4).
  Чистый node-тест находит дерево Chromium так же, как `build.sh`
  (`CHROMIUM_DIR` или `~/repos/chromium`).
- Стратегия переподключения сокета в расширении (пределы, что буферизуем).
- Внешний вид карточек инструментов и `extension_ui_request` в панели (следовать
  `agent.ts`).
- Имя аксессора id сессии (`ctx.sessionManager.getSessionId()` /
  `getSessionFile()`) по исходникам 1.7.0.
- Точный список маркеров папки Pi и допустимость `/` в `base` (`accounts.cc`).
- Как именно `JsonlProcess` обходит EAGAIN: синхронный `write` циклом
  или очередь на потоке читателя — контракт из 2.1.
- Тексты README.
- Есть ли параметр `timeout` у CDP `Runtime.evaluate` в `CHROMIUM_REVISION`
  (свой таймер на 30 с остаётся в любом случае).
- Строитель не решает: перечень вопросов из §8.

### Часть 7 — Список изменений по файлам (ориентировочно)

| Файл | Что |
|---|---|
| `chrome/browser/meridian/workbench/agents.{h,cc}` | Workbench (1.1, 1.2): `pi` в `Agents()`, ветка LaunchSpec, `private_text()`; принимает `PiExtensionFile()`/`MeridianMcpEnv()` из `ai/pi_sessions.cc`, когда они нужны обоим (2.2) |
| `chrome/browser/meridian/agent/pi_extension.ts` | новый: MCP-сервер + репортер Mission Control |
| `chrome/browser/meridian/BUILD.gn` | `kPiExtensionTs` в `agent_embed`, новые sources |
| `chrome/browser/meridian/mission/mission_control.cc` | `pi` в `kNames`, токен/сокет, ветка claude для `kind == "pi"` |
| `chrome/browser/meridian/workbench/workbench_handler.cc` | восстановление `--session <id>` |
| `chrome/browser/meridian/ai/accounts.cc` | vendor Pi |
| `chrome/browser/meridian/agent/agent_cli.cc` | `KnownClis` + `PiArgs` |
| `chrome/browser/meridian/prefs.{h,cc}` | чат: `kPiChatId`, `kPiChatSessionId`; часть 3: `kAgentJsSites` |
| `chrome/browser/meridian/sidebar.mojom` | `PiSession*`, `AskAgentAction(…, site)` |
| `chrome/browser/meridian/ai/jsonl_process.{h,cc}` | новый: JSONL-релея |
| `chrome/browser/meridian/ai/pi_sessions.{h,cc}` | новый: `PiSessions` |
| `chrome/browser/meridian/sidebar_handler.{h,cc}` | mojo-обвязка |
| `chrome/browser/meridian/agent/agent_service.cc` | `world: main`, `kAgentJsSites`, `MainWorldJavaScript` |
| `chrome/browser/meridian/agent/agent_tools.json` | `world` |
| `webui_browser/meridian/pi_rpc.ts`, `chat_backend.ts`, `pi_chat_backend.ts`; `webui_browser/BUILD.gn` (`ts_files`) | новые (чат) |
| `webui_browser/meridian/ask.ts`, `ask.html.ts`, `ask.css` | чат: `ChatBackend`, меню модели и уровня мышления, карточка вопроса расширения |
| `webui_browser/meridian/agent.ts`, `settings.{ts,html.ts}` | части 3–4: кнопка «Always on», список сайтов |
| `chrome/browser/meridian/setup_profile.cc` | первый запуск находит `.pi/agent` |
| `chromium/tests/{pi_rpc,pi_extension,pi_chat}.test.mjs` | тесты чата: node (протокол, расширение), CDP со стенд-ином `pi`, opt-in с настоящим Pi |
| `chromium/tests/{agent_tools,workbench_launcher}.test.mjs` | тесты частей 1, 3, 4 |
| `chromium/README.md`, `chromium/PLAN.md` | упоминания Pi |

| Юнит-тесты | чат: `jsonl_process_unittest.cc`, `accounts_unittest.cc` (vendor Pi); Workbench: `agents_unittest.cc`, `agent_cli_unittest.cc`; `mission_control_unittest.cc` не появляется (нет юнит-инфраструктуры, 1.4) |

### Часть 8 — Вопросы, на которые отвечает человек (после проверки строителем)

Проверка строителем пройдена; его вопросы, которые могу решить только я,
решены в тексте выше как «моё решение». Единственный вопрос, менявший то, что
строится, задан и отвечен при согласовании:

1. **Один разговор Pi на профиль (оба окна показывают одно и то же) или по
   разговору на окно?** — **на профиль** (подтверждено человеком 2026-11-28,
   2.2): один процесс, один узел Mission Control, без хранения id чата в
   восстановлении окна.

## 9. Риски

- **Репортер Mission Control в расширении** — ещё один писатель в сокет; канал
  уже рассчитан на несколько сессий (токен на сессию), лимиты те же.
- **`registerMcpServer` при уже существующем `meridian`** (после Connect) —
  §1.3, строитель проверяет по исходникам.
- **RPC-чат с полными инструментами** = `bash` с правами человека. Осознанно;
  песочница — второй очередью.
- **CDP-клиент в основном мире** — страница видит выполняемый код (как DevTools);
  CSP страницы на само вычисление не влияет; подтверждение — то же.
- **Флейк тестов с реальной моделью**: ждать устойчивого состояния, не снов; 5–8
  прогонов; при флейке — искать причину в автодополнении/фокусе, как в CLAUDE.md §5.

## 10. Признаки готовности

- Workbench: Pi в лаунчере, `mcp__meridian__list_tabs` из TUI работает, Mission
  Control показывает статус Pi, восстановление после рестарта, аккаунт по
  space, Connect.
- Чат: ⌘J с Pi вызывает инструменты, стримит, показывает карточки, выбор
  модели, история после рестарта.
- DOM: `world: main` читает переменные страницы и заполняет поля; «Always on
  <site>» работает и редактируется в Settings.
- `chromium/tests/run.sh` зелёный; упакованное приложение проходит затронутые
  тесты; README обновлён; REVIEW-ME маркеры на месте (по правилу).
- Ничего не записано в папки Pi человека, кроме явного Connect.
