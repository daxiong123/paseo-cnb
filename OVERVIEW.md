# Better Paseo CNB

Better Paseo CNB brings CNB ISSUE triage, pull requests (PRs), and build checks into Paseo. Use **CNB 待办** in the sidebar to triage work across repositories, and the **CNB** workspace panel to work on ISSUE and review PRs. On wide screens the inbox shows the list beside the detail (the detail can expand to full width); on narrow screens opening a detail keeps your filters and scroll position behind a back button. The plugin interface is available in Simplified Chinese.

## Connect to CNB

The daemon host needs Paseo 0.17.4 or later, Git, and a stable release of cnb-cli 1.24.14 or later. Sign in with `cnb login --host cnb.cool` as the system user running the daemon, then select **检查连接** under **Settings → Plugins → Better Paseo CNB → CNB 连接**. For a remote daemon, run the login command on the remote host. If the daemon cannot find the CLI, set `CNB_CLI_PATH` in its environment to the executable's absolute path.

The plugin discovers CNB repositories from your Paseo projects' Git remotes, including `https://cnb.cool`, `https://git.cnb.cool`, and CNB SSH remotes. If a project has multiple CNB repositories, select one in the **CNB** workspace panel. You can also enter a CNB repository HTTPS URL there.

## ISSUE, pull requests, and build checks

- The **CNB 待办** badge counts all open ISSUE and PR entries once per repository, independent of filters and pagination. It refreshes every five minutes and when you refresh the inbox. Zero is hidden. A warning with `≥` marks a partial count. Select the warning to inspect failures or retry.
- **全部** groups open ISSUE and PR entries by repository. Each repository has its own **加载更多** button. Filter by repository, type, assignee or review status. Search matches all space-separated terms across title, number, author, label, repository path and type. Search, oldest-first and most-commented views scan subsequent pages in the selected repositories.
- Open an ISSUE from the inbox or workspace panel to read its Markdown description and discussion. Choose a local base branch to create a worktree and optionally start an agent, or link an existing workspace from its panel. Comments use the displayed CLI account. Retrying unchanged text in the same panel checks for an existing comment by author, request marker and body.
- In existing conversations, projects with a CNB remote or a manual pairing show **CNB ISSUE** above the input. The current repository tab pins the linked ISSUE and lists open items by recent activity. Search by keyword, number or link, or load more.
- Use **跨仓库** in the same picker to search by title, number or URL across repositories. Select an ISSUE to insert its number, title, link and excerpt as editable text in your draft. Select it again to remove an unchanged reference. You decide when to send.
- In **New workspace**, choose an open ISSUE in the selected project. On compact screens, open the model menu if prompted to insert the reference. When launching an agent, creation pauses if the first message lacks the selected reference. Clearing the selection preserves other text and attachments.
- The workspace panel has **ISSUE**, **PR**, and **动态** tabs. After pushing your branch, create or reuse a PR from the current branch card. The overview shows merge conditions, the description, and linked workspaces. Enter a target branch by hand if it exists only on the remote. Switch changed files through directory-grouped file tree (or a file selector on narrow screens), view color-coded diffs, and see inline review comments beneath their code lines before submitting comments, approvals, or requests for changes. Review drafts survive tab, file, and PR switches. Open a review worktree for a same-repository PR, or review a fork PR directly in the panel. Open the PR on CNB to merge it.
- Select a failed check, build stage or review comment to prepare a draft. Failed builds load in batches of 20. You can preview and edit the draft before adding it to an agent’s input.
- Workspace lists support loading more ISSUE and PR entries. ISSUE searches use CNB keywords, and PR filters scan subsequent pages. A network failure on a later page keeps existing results and lets you retry that page. Losing access or changing accounts hides stale content.
- Open an ISSUE or PR above the chat input or below Markdown content. A single link opens directly. For multiple links, the **CNB 链接** menu lists up to three. You can also use `/cnb <url>` or paste a link into the inbox or workspace search field. Choose where shortcuts open or disable recent message lookup in **CNB 连接**.
- On desktop and web, turn on **单击聊天链接打开 CNB 插件** in **CNB 连接** to open linked ISSUE and PR numbers directly from an active workspace chat, including older messages. This per-host option is off by default and works independently of recent message lookup. The arrow in the Better Paseo hover card still opens the website.

## Repository activity and data access

Repository activity sync is optional and runs once a minute while a Paseo client is connected; open it from the **动态** tab. Automatic backlink comments are off by default. If you enable them for a repository, the plugin uses the authorized CNB account to post the HTTPS workspace link you confirmed. Anyone who can read the resulting comment can see that link. When a delivery is uncertain, **核对并重试** first checks for the original author's comment; it only reposts while the original authorization is still valid and at least one minute has passed since the last attempt.

The daemon uses your cnb-cli credentials to call the CNB API. API access depends on the CNB account's permissions, and Git fetch and push use the project's existing Git credentials. Workspace associations and confirmed links are stored in Paseo workspace metadata. Repository settings, link preferences and sync state are stored on the daemon host.

Starting an agent from an ISSUE sends its title, URL, and up to 6,000 characters of its body to the selected agent. ISSUE references you send in a draft become part of the conversation and can reach the agent provider. ISSUE comments, submitted PRs, reviews, and backlink comments go to CNB.
