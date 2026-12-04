# Git Branches

Расширение VS Code для управления ветками Git. Рабочее название папки и проекта — `git-branches`.

## Зачем

Во встроенном Git VS Code не хватает удобного управления ветками: дерева локальных и удалённых веток, upstream, ahead/behind, массовых операций и сравнения веток. Расширение закрывает только эту дыру и не пытается заменить встроенный Source Control.

Визуальный ориентир — область «Ветки» в SmartGit: группы HEAD / Local Branches / Remotes / Tags, текущая ветка, upstream, счётчики и контекстное меню. Раздел встраивается в штатный контейнер Source Control рядом с «Изменениями» и «Графом», а не занимает отдельную иконку в Activity Bar.

Статус: v0.1.0 — базовая часть v1 реализована.

## Границы v1

Входит:

- view «Ветки» внутри контейнера Source Control (ключ `scm`, контейнер `workbench.view.scm`), без отдельного view container в Activity Bar;
- группы `HEAD`, «Локальные ветки», remotes (по каждому remote), «Теги»;
- текущая ветка, upstream, `ahead/behind`, `gone`, detached HEAD;
- checkout локальной и удалённой ветки;
- создание ветки от выбранной;
- переименование и удаление ветки;
- merge и merge `--ff-only`;
- fetch одного remote и всех remote;
- push текущей и не-current ветки, выбор remote, установка upstream;
- set/unset upstream;
- копирование имени ветки;
- сравнение ветки с HEAD и двух выбранных веток;
- несколько репозиториев в workspace;
- обновление дерева после операций и изменений Git-состояния.

Не входит:

- изменения, stage/unstage, commit, discard — остаются во встроенном Source Control;
- граф коммитов и история — остаются в Git Graph/GitLens;
- pull (в v1 только fetch);
- rebase, cherry-pick, reset, move ветки, stash;
- создание/удаление/редактирование тегов (в v1 теги только отображаются);
- разрешение конфликтов merge — после конфликта открывается встроенный Source Control;
- работа с worktree, submodule, LFS и несколькими remote одновременно;
- собственный webview, сервер, демон, телеметрия.

## UI

### Размещение

- View `gitBranches.branches` («Ветки») регистрируется в штатном контейнере Source Control через `"views": { "scm": [...] }` в `package.json` (контейнер `workbench.view.scm`).
- Отдельный view container в Activity Bar не создаётся.
- Раздел выглядит как обычная сворачиваемая секция Source Control — так же, как «Репозитории», «Изменения» и «Граф». Его можно скрыть и показать через меню `…` в заголовке Source Control.
- Пользователь может перетащить view во вторичный сайдбар; это не должно ломать поведение.
- Если репозиторий один — группы показываются корнем. Если репозиториев несколько — корень на репозиторий, внутри группы.
- Визуал — нативные `TreeItem`, `ThemeIcon` и цвета темы. Своих иконок, webview и кастомной отрисовки нет.

### Дерево

```text
HEAD
  master            3a010329
Локальные ветки     3
  master            origin/master  ↑2 ↓1  HEAD
  feature/login     origin/feature/login
  fix/crash
origin              15
  main
  feature/login
  ...
Теги                4
  v1.0.0            b4c2e19
  v1.1.0            1a2b3c4
```

Счётчики групп и hash выводятся в `description` элемента — серым справа от имени, как принято в нативных деревьях VS Code. Имена групп локализованы, `HEAD` и имена remote остаются как есть.

Строка локальной ветки:

- иконка `git-branch`; текущая — та же иконка цвета `charts.blue`;
- имя;
- upstream, если есть;
- `↑N` / `↓M`, если есть;
- `gone`, если upstream удалён;
- `HEAD` у текущей ветки;
- tooltip: последний коммит (hash + subject), upstream, ahead/behind, путь репозитория.

Строка remote-ветки: имя ветки, remote в tooltip, действия через контекстное меню. Символическая ссылка `origin/HEAD` не показывается.

Группа remote: имя и количество веток, inline-кнопка fetch. Группа «Теги»: имя тега и commit hash. Теги в v1 только отображаются.

### Действия

Контекстное меню локальной ветки:

- Checkout (только не-current);
- Create Branch from…;
- Merge into Current;
- Merge `--ff-only` into Current;
- Push;
- Push to…;
- Set Upstream…;
- Unset Upstream (если upstream есть);
- Rename;
- Delete (только не-current);
- Copy Name;
- Compare with HEAD.

Контекстное меню текущей ветки не содержит Checkout и Delete.

Контекстное меню remote-ветки:

- Checkout (создать локальную с `--track`);
- Create Branch from…;
- Merge into Current;
- Merge `--ff-only` into Current;
- Compare with HEAD;
- Copy Name.

Контекстное меню группы remote: Fetch, Fetch All. Inline-кнопка fetch на группе.

Заголовок view: Refresh, Create Branch, Fetch All.

При выделении двух веток доступно Compare Selected. Сравнение открывает список изменённых файлов и diff через `vscode.diff`.

### Подтверждения и ошибки

- Delete и force-delete — модальное подтверждение.
- Merge в текущую ветку — подтверждение с именами source и target.
- При конфликте merge: сообщение с кнопкой «Open Source Control», без собственного UI конфликтов.
- Ошибки Git показываются в notification с кнопкой «Show Output»; stdout/stderr пишутся в Output Channel «Git Branches».
- Fetch/push/merge идут через `window.withProgress`; долгие операции можно отменить.
- Force push не делается. Reset и move ветки в v1 отсутствуют.

## Команды

Все команды доступны из Command Palette.

| Команда | Назначение |
|---|---|
| `gitBranches.refresh` | Перечитать ветки |
| `gitBranches.fetchAll` | `git fetch --all --prune` |
| `gitBranches.fetchRemote` | Fetch одного remote |
| `gitBranches.createBranch` | Создать ветку от текущей/выбранной |
| `gitBranches.checkout` | Переключиться на ветку |
| `gitBranches.compareWithHead` | Сравнить ветку с HEAD |
| `gitBranches.compareSelected` | Сравнить две выбранные ветки |
| `gitBranches.merge` | Merge в текущую |
| `gitBranches.mergeFf` | Merge `--ff-only` в текущую |
| `gitBranches.push` | Push ветки |
| `gitBranches.pushTo` | Push с выбором remote/upstream |
| `gitBranches.rename` | Переименовать |
| `gitBranches.delete` | Удалить |
| `gitBranches.setUpstream` | Установить upstream |
| `gitBranches.unsetUpstream` | Снять upstream |
| `gitBranches.copyName` | Скопировать имя |
| `gitBranches.showOutput` | Открыть Output Channel «Git Branches» |

## Настройки

- `gitBranches.confirmDestructive` — подтверждать delete/force-delete. По умолчанию `true`.
- `gitBranches.fetchPrune` — добавлять `--prune` к fetch. По умолчанию `true`.
- `gitBranches.showTags` — показывать группу «Теги». По умолчанию `true`.

## План паритета со SmartGit

Паритет набирается этапами, без собственного UI для changes/commit/history.

1. **v0.1 — базовое дерево (готово).** HEAD, локальные ветки, remotes по группам, теги, upstream, ahead/behind, gone, detached HEAD; checkout, create, rename, delete, merge, ff-merge, fetch, push, push to, set/unset upstream, copy, compare with HEAD и compare selected.
2. **v0.2 — операции уровня ветки.** Pull, удаление remote-ветки, создание/удаление/push тегов, abort merge/rebase, rebase, cherry-pick, reset, move ветки, stash, Other Refs и Recyclable (reflog), фильтрация и избранные ветки.
3. **v0.3 — окружение.** Worktree, submodules, несколько remote в одном диалоге, произвольные refspec, сравнение произвольных ссылок, интеграция с историей/графом, работа с конфликтами без выхода из раздела.

## Разработка

```bash
npm install
npm run check-types
npm test
npm run build
npm run vsix
```

Собранный VSIX устанавливается командой `code --install-extension git-branches-0.1.0.vsix`.

## Технические требования

- TypeScript, VS Code Extension API, без webview и без UI-фреймворка.
- Сборка — esbuild, упаковка — `vsce package`, установка через VSIX.
- `engines.vscode` — актуальный стабильный на момент реализации.
- Git — системный, должен быть в `PATH`. Версия — не ниже 2.30.
- Платформы: Windows в первую очередь, macOS/Linux не ломать.
- Никаких native-модулей и обязательных runtime-зависимостей.

### Источники данных

- Репозитории и события — API встроенного расширения `vscode.git` (`extensions.getExtension('vscode.git')`).
- Список веток, upstream, ahead/behind, теги — `git for-each-ref` с NUL-разделителями:
  `%(HEAD)%00%(refname)%00%(refname:short)%00%(upstream:short)%00%(upstream:track)%00%(objectname:short)%00%(subject)`.
- Текущая ветка — `git symbolic-ref --short -q HEAD`; detached — `git log -1 --format=%h%x00%s`.
- Remote — `git remote`; группировка remote-веток по префиксу `refs/remotes/<remote>/`.
- `%(upstream:track)` парсится в `ahead`, `behind`, `gone`.
- Сравнение — `git diff --name-status <a>..<b>`, содержимое — `git show <ref>:<path>`.

### Запуск Git

- Только `execFile`, без shell и без интерполяции пользовательских строк в команду.
- Аргументы массивом: `git -C <root> <args...>`.
- `GIT_TERMINAL_PROMPT=0`, таймаут на команду, вывод в Output Channel.
- Для push/fetch использовать credential helper, настроенный в системе; свои токены не хранить.
- После каждой операции — refresh затронутого репозитория.

### Сравнение

- Свой `TextDocumentContentProvider` со схемой `git-branches:` для `git show <ref>:<path>`.
- `vscode.diff` для пары «ref A / ref B» или «ref / working tree».
- Список файлов — QuickPick с статусом (A/M/D/R) и путём.
- Бинарные файлы — сообщение, без diff.

### Структура кода

```text
src/
  extension.ts
  log.ts
  git/
    runner.ts
    parse.ts
    refs.ts
    commands.ts
    api.ts
  branches/
    provider.ts
    nodes.ts
    actions.ts
  compare/
    provider.ts
  test/
    parse.test.ts
    repo.test.ts
```

### Проверки

- Unit-тесты на парсинг `for-each-ref`, ahead/behind, группировку remote, фильтрацию `origin/HEAD` и `name-status -z`.
- Интеграционные тесты на временном репозитории: чтение модели, checkout, create, set upstream, push, fetch, delete.
- Ручная проверка на репозитории с локальными ветками, несколькими remote, upstream, gone, detached HEAD и тегами.
- Проверка multi-repo workspace.
- Проверка, что при ошибке Git расширение не зависает и показывает stderr.

## Критерии готовности v1

- Дерево корректно показывает HEAD, локальные ветки, remote-ветки по группам и теги.
- Текущая ветка, upstream, ahead/behind, gone и detached HEAD отображаются верно.
- Checkout, create, rename, delete, merge, ff-merge, fetch, push, set/unset upstream и copy работают и обновляют дерево.
- Compare with HEAD и Compare Selected открывают корректные diff'ы.
- Конфликт merge не ломает расширение и предлагает открыть Source Control.
- Multi-repo workspace не смешивает ветки разных репозиториев.
- Нет собственного UI для changes/commit/history и нет webview.
