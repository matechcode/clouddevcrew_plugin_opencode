import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

type User = { id: string; name: string; email: string }
type Workspace = { id: string; name: string; accountName: string; role: string }
type Task = {
  id: string
  shortId: string
  title: string
  description: string
  featureName: string
  projectId: string
  projectName: string
  workspaceId: string
  workspaceName: string
  status: { id: string; name: string; category: string; color: string }
  priority: string
  assigneeName: string | null
  dueDate: string | null
  commentCount: number
  subtaskCount: number
  subtaskDoneCount: number
  blocked: boolean
  plannerFlag: string
  branch: string | null
}
type Comment = {
  id: string
  authorName: string
  authorKind: string
  body: string
  createdAt: string
  taskTitle: string
}
type Device = { userCode: string; verificationUrl: string; deviceCode: string }
type Detail = { task: Task; context: string; comments: Comment[] }

const PRIORITY_LABEL: Record<string, string> = {
  urgent: "Urgent",
  high: "High",
  normal: "Normal",
  low: "Low",
  none: "No priority",
}
const PRIORITY_ORDER = ["urgent", "high", "normal", "low", "none"]

function priorityVariant(priority: string): "danger" | "warning" | "accent" | "neutral" {
  if (priority === "urgent") return "danger"
  if (priority === "high") return "warning"
  if (priority === "normal") return "accent"
  return "neutral"
}

function statusVariant(category: string): "success" | "warning" | "accent" | "neutral" {
  if (category === "done" || category === "closed") return "success"
  if (category === "review") return "warning"
  if (category === "active") return "accent"
  return "neutral"
}

function timeAgo(value: string): string {
  if (!value) return ""
  const then = new Date(value).getTime()
  if (Number.isNaN(then)) return ""
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000))
  if (seconds < 45) return "just now"
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  return `${days} d ago`
}

function formatDate(value: string): string {
  if (!value) return ""
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const System = ctx.GetService("System")
  const Layout = ctx.GetService("Layout")
  const changed = ctx.CreateSignal()
  const searchEditor = ctx.CreateEditor("")
  const commentEditor = ctx.CreateEditor("")

  const state = {
    loading: true,
    signedIn: false,
    apiUrl: "",
    user: null as User | null,
    device: null as Device | null,
    copied: false,
    workspaces: [] as Workspace[],
    workspaceId: "",
    tasks: [] as Task[],
    detail: null as Detail | null,
    activeTaskId: "",
    refreshing: false,
    starting: false,
    posting: false,
    lastUpdated: "",
    showContext: false,
    error: "",
  }

  const rpc = async (method: string, input: Record<string, unknown> = {}) => {
    const result = await Server.RpcAsync("devcrew", method, input)
    if (!result.ok) throw new Error(String(result.error ?? "Devcrew request failed"))
    const body = result.json as Record<string, unknown> | undefined
    const output = body && typeof body.output === "object" && body.output !== null
      ? body.output as Record<string, unknown>
      : body
    return (output ?? {}) as Record<string, unknown>
  }

  const loadWorkspaces = async () => {
    const result = await rpc("workspaces.list")
    state.workspaces = ((result.workspaces as Workspace[] | undefined) ?? [])
    if (!state.workspaces.some((workspace) => workspace.id === state.workspaceId)) {
      state.workspaceId = state.workspaces[0]?.id ?? ""
    }
  }

  const loadTasks = async () => {
    if (!state.signedIn) return
    state.refreshing = true
    changed.Fire()
    try {
      const result = await rpc("tasks.list", state.workspaceId ? { workspaceId: state.workspaceId } : {})
      state.tasks = (result.tasks as Task[] | undefined) ?? []
      state.lastUpdated = String(result.refreshedAt ?? new Date().toISOString())
      state.error = ""
    } catch (error) {
      state.error = error instanceof Error ? error.message : "Could not load tasks"
    } finally {
      state.refreshing = false
      changed.Fire()
    }
  }

  const refresh = async () => {
    try {
      const status = await rpc("auth.status")
      state.apiUrl = String(status.apiUrl ?? "")
      state.signedIn = Boolean(status.signedIn)
      state.user = (status.user as User | undefined) ?? null
      if (state.signedIn) {
        await loadWorkspaces()
        await loadTasks()
      } else {
        state.tasks = []
      }
      state.error = ""
    } catch (error) {
      state.error = error instanceof Error ? error.message : "Could not reach Devcrew"
    } finally {
      state.loading = false
      changed.Fire()
    }
  }

  const signIn = async () => {
    try {
      const device = await rpc("auth.start", { name: "OpenCode Desktop" })
      state.device = {
        userCode: String(device.userCode ?? ""),
        verificationUrl: String(device.verificationUrl ?? ""),
        deviceCode: String(device.deviceCode ?? ""),
      }
      state.error = ""
    } catch (error) {
      state.error = error instanceof Error ? error.message : "Could not start sign-in"
    } finally {
      changed.Fire()
    }
  }

  const poll = async () => {
    if (!state.device) return
    try {
      const result = await rpc("auth.poll", { deviceCode: state.device.deviceCode })
      if (result.status === "approved") {
        state.device = null
        await refresh()
      }
    } catch (error) {
      state.error = error instanceof Error ? error.message : "Sign-in failed"
      changed.Fire()
    }
  }

  const copyCode = () => {
    if (!state.device?.userCode) return
    System.CopyText(state.device.userCode)
    state.copied = true
    changed.Fire()
    setTimeout(() => {
      state.copied = false
      changed.Fire()
    }, 1400)
  }

  const openTask = async (task: Task) => {
    state.activeTaskId = task.id
    changed.Fire()
    try {
      const result = await rpc("tasks.get", { taskId: task.id })
      state.detail = {
        task: result.task as Task,
        context: String(result.context ?? ""),
        comments: (result.comments as Comment[] | undefined) ?? [],
      }
      state.error = ""
    } catch (error) {
      state.error = error instanceof Error ? error.message : "Could not open task"
    } finally {
      changed.Fire()
    }
  }

  const closeDrawer = () => {
    state.detail = null
    state.activeTaskId = ""
    state.showContext = false
    state.error = ""
    changed.Fire()
  }

  const startTask = async () => {
    if (!state.detail || state.starting) return
    state.starting = true
    changed.Fire()
    try {
      const result = await rpc("tasks.start", { taskId: state.detail.task.id })
      state.detail = { ...state.detail, task: result.task as Task, context: String(result.context ?? "") }
      state.error = ""
      await loadTasks()
    } catch (error) {
      state.error = error instanceof Error ? error.message : "Could not start task"
    } finally {
      state.starting = false
      changed.Fire()
    }
  }

  const postComment = async () => {
    const body = commentEditor.Text().trim()
    if (!state.detail || !body || state.posting) return
    state.posting = true
    changed.Fire()
    try {
      await rpc("comments.post", { taskId: state.detail.task.id, body })
      commentEditor.SetText("")
      await openTask(state.detail.task)
    } catch (error) {
      state.error = error instanceof Error ? error.message : "Could not post comment"
    } finally {
      state.posting = false
      changed.Fire()
    }
  }

  const signOut = async () => {
    await rpc("auth.logout")
    state.detail = null
    state.activeTaskId = ""
    state.device = null
    state.workspaceId = ""
    await refresh()
  }

  const changeWorkspace = (value: string) => {
    if (value === state.workspaceId) return
    state.workspaceId = value
    state.detail = null
    state.activeTaskId = ""
    state.tasks = []
    void loadTasks()
  }

  const workspaceOptions = () => state.workspaces.map((workspace) => ({
    value: workspace.id,
    label: workspace.accountName ? `${workspace.name} · ${workspace.accountName}` : workspace.name,
  }))

  const panelUrl = (task: Task) =>
    `${state.apiUrl}/w/${task.workspaceId}/projects/${task.projectId}?task=${task.id}`

  const renderSignedOut = (view: any) => {
    if (state.device) {
      return ui.col({ pad: 16, gap: 10, w: "full" }, [
        ui.text("Connect this device", { size: 15, weight: "semibold" }),
        ui.text("1. Open the Devcrew device page", { size: 12, color: "text-weak" }),
        ui.text(state.device.verificationUrl, { size: 11, color: "text-weak", selectable: true }),
        ui.row({ gap: 8 }, [
          ui.button({
            text: "Open page",
            icon: "square-arrow-top-right",
            size: "small",
            onPress: view.Handler(() => System.OpenExternal(state.device!.verificationUrl)),
          }),
          ui.button({
            text: state.copied ? "Copied" : "Copy code",
            icon: "copy",
            size: "small",
            variant: "ghost",
            onPress: view.Handler(copyCode),
          }),
        ]),
        ui.divider({}),
        ui.text("2. Enter this code and approve", { size: 12, color: "text-weak" }),
        ui.text(state.device.userCode || "Waiting for code…", { size: 22, weight: "bold", mono: true, selectable: true }),
        ui.text("3. Return here and confirm", { size: 12, color: "text-weak" }),
        ui.row({ gap: 8 }, [
          ui.button({ text: "I approved it", size: "small", onPress: view.Handler(() => { void poll() }) }),
          ui.button({
            text: "Back",
            size: "small",
            variant: "ghost",
            onPress: view.Handler(() => { state.device = null; state.error = ""; changed.Fire() }),
          }),
        ]),
        state.error ? ui.text(state.error, { size: 11, color: "status-danger" }) : null,
      ].filter(Boolean))
    }
    return ui.col({ pad: 18, gap: 10, w: "full" }, [
      ui.text("Devcrew", { size: 16, weight: "semibold" }),
      ui.text("Your assigned tasks, briefs and discussion inside OpenCode.", { size: 12, color: "text-weak" }),
      ui.button({
        text: "Sign in to Devcrew",
        size: "small",
        onPress: view.Handler(() => { void signIn() }),
      }),
      ui.text("A device code is used, no password is stored.", { size: 11, color: "text-weaker" }),
      state.error ? ui.text(state.error, { size: 11, color: "status-danger" }) : null,
    ].filter(Boolean))
  }

  const statusDot = (task: Task) => ui.box({
    w: 8,
    h: 8,
    radius: 4,
    fill: ui.hex(task.status.color || "#64748b"),
  })

  const renderTaskCard = (view: any, task: Task) => {
    const selected = state.activeTaskId === task.id
    const meta = [
      task.dueDate ? `Due ${formatDate(task.dueDate)}` : "",
      Number(task.subtaskCount) > 0 ? `${task.subtaskDoneCount}/${task.subtaskCount} subtasks` : "",
      Number(task.commentCount) > 0 ? `${task.commentCount} comment${Number(task.commentCount) === 1 ? "" : "s"}` : "",
    ].filter(Boolean)
    return ui.frame({
      direction: "col",
      gap: 6,
      pad: 10,
      w: "full",
      radius: 8,
      fill: selected ? "surface-selected" : "surface-1",
      border: selected ? "border-strong" : "border-weak",
      borderWidth: 1,
      cursor: "pointer",
      onPress: view.Handler(() => { void openTask(task) }),
    }, [
      ui.row({ gap: 6, align: "center" }, [
        statusDot(task),
        ui.text(task.status.name, { size: 10, color: "text-weak", noWrap: true }),
        task.blocked ? ui.badge({ text: "Blocked", variant: "danger" }) : null,
        ui.spacer(),
        ui.text(task.priority === "none" ? "" : (PRIORITY_LABEL[task.priority] ?? task.priority), {
          size: 10,
          color: task.priority === "urgent" ? "status-danger" : task.priority === "high" ? "status-warning" : "text-weak",
          noWrap: true,
        }),
      ].filter(Boolean)),
      ui.text(task.title, { size: 13, weight: "semibold", maxLines: 2 }),
      ui.text([task.featureName, task.projectName].filter(Boolean).join(" · ") || task.workspaceName, {
        size: 11,
        color: "text-weak",
        truncate: true,
      }),
      ui.row({ gap: 8, align: "center" }, [
        ui.text(task.shortId, { size: 10, color: "text-weaker", mono: true, noWrap: true }),
        meta.length ? ui.text(meta.join("  ·  "), { size: 10, color: "text-weaker", truncate: true }) : null,
        ui.spacer(),
        ui.icon("chevron-right", { size: 12, color: "text-weaker" }),
      ].filter(Boolean)),
    ])
  }

  const renderEmpty = (view: any) => ui.col({ pad: 24, gap: 8, align: "center", w: "full" }, [
    ui.icon("task", { size: 22, color: "text-weaker" }),
    ui.text("No assigned tasks", { size: 14, weight: "semibold" }),
    ui.text("Assign a task in Devcrew, then refresh.", { size: 12, color: "text-weak", textAlign: "center" }),
    ui.button({
      text: "Refresh tasks",
      icon: "refresh",
      size: "small",
      variant: "ghost",
      onPress: view.Handler(() => { void loadTasks() }),
    }),
  ])

  const renderList = (view: any) => {
    const query = searchEditor.Text().trim().toLowerCase()
    const filtered = state.tasks.filter((task) => {
      if (!query) return true
      const haystack = `${task.title} ${task.projectName} ${task.featureName} ${task.shortId}`.toLowerCase()
      return haystack.includes(query)
    })
    const groups = PRIORITY_ORDER
      .map((priority) => ({ priority, tasks: filtered.filter((task) => task.priority === priority) }))
      .filter((group) => group.tasks.length > 0)
    const orphan = filtered.filter((task) => !PRIORITY_ORDER.includes(task.priority))

    return ui.col({ w: "full", h: "full", scrollY: true, pad: 12, gap: 10 }, [
      ui.row({ justify: "between", align: "center", gap: 8 }, [
        ui.text("Devcrew", { size: 15, weight: "semibold" }),
        ui.row({ gap: 4, align: "center" }, [
          ui.iconButton({
            icon: "refresh",
            label: "Refresh tasks",
            size: "small",
            variant: "ghost",
            onPress: view.Handler(() => { void loadTasks() }),
          }),
          ui.iconButton({
            icon: "settings-gear",
            label: "Sign out",
            size: "small",
            variant: "ghost",
            onPress: view.Handler(() => { void signOut() }),
          }),
        ]),
      ]),
      ui.select({
        value: state.workspaceId,
        options: workspaceOptions(),
        placeholder: state.workspaces.length ? "Choose a workspace" : "No workspaces",
        disabled: state.workspaces.length === 0,
        onChange: view.Handler((event: any) => changeWorkspace(String(event.value ?? ""))),
      }),
      ui.field({
        key: "search",
        editor: searchEditor,
        placeholder: "Search tasks",
        icon: "magnifying-glass",
        clearable: true,
      }),
      ui.row({ justify: "between", align: "center", gap: 8 }, [
        ui.text(
          `${filtered.length} task${filtered.length === 1 ? "" : "s"}${state.user ? ` for ${state.user.name}` : ""}`,
          { size: 10, color: "text-weaker" },
        ),
        state.lastUpdated
          ? ui.text(`Updated ${timeAgo(state.lastUpdated)}`, { size: 10, color: "text-weaker" })
          : null,
      ].filter(Boolean)),
      state.error ? ui.frame({
        direction: "col",
        gap: 6,
        pad: 10,
        w: "full",
        radius: 8,
        fill: "surface-1",
        border: "border-weak",
        borderWidth: 1,
      }, [
        ui.row({ gap: 6, align: "center" }, [
          ui.icon("circle-exclamation", { size: 12, color: "status-danger" }),
          ui.text("Could not load tasks", { size: 12, weight: "semibold" }),
        ]),
        ui.text(state.error, { size: 11, color: "text-weak" }),
        ui.button({
          text: "Retry",
          size: "small",
          variant: "ghost",
          onPress: view.Handler(() => { void loadTasks() }),
        }),
      ]) : null,
      state.refreshing && state.tasks.length === 0
        ? ui.col({ gap: 8, pad: 12 }, [
          ui.text("Loading tasks…", { size: 12, color: "text-weak" }),
          ui.progressBar({ indeterminate: true, height: 2 }),
        ])
        : null,
      !state.refreshing && filtered.length === 0 && !state.error
        ? renderEmpty(view)
        : null,
      ...groups.map((group) => ui.col({ gap: 6, w: "full" }, [
        ui.row({ gap: 6, align: "center" }, [
          ui.text((PRIORITY_LABEL[group.priority] ?? group.priority).toUpperCase(), {
            size: 9,
            weight: "semibold",
            color: group.priority === "urgent"
              ? "status-danger"
              : group.priority === "high"
                ? "status-warning"
                : "text-weaker",
            tracking: 0.6,
          }),
          ui.text(String(group.tasks.length), { size: 9, color: "text-weaker" }),
        ]),
        ...group.tasks.map((task) => renderTaskCard(view, task)),
      ])),
      orphan.length
        ? ui.col({ gap: 6, w: "full" }, orphan.map((task) => renderTaskCard(view, task)))
        : null,
    ].filter(Boolean))
  }

  const commentLine = (view: any, task: Task, comment: Comment) => {
    const fromSibling = comment.taskTitle && comment.taskTitle !== task.title
    return ui.col({ gap: 3, w: "full" }, [
      ui.row({ gap: 6, align: "center" }, [
        ui.icon(comment.authorKind === "agent" ? "brain" : "comment", { size: 11, color: "text-weaker" }),
        ui.text(comment.authorName || "Unknown", { size: 10, weight: "semibold", color: "text-weak", noWrap: true }),
        ui.text(timeAgo(comment.createdAt), { size: 9, color: "text-weaker", noWrap: true }),
        fromSibling ? ui.text(`from ${comment.taskTitle}`, { size: 9, color: "text-weaker", truncate: true }) : null,
      ].filter(Boolean)),
      ui.text(comment.body, { size: 12, wrap: true }),
    ])
  }

  const renderDrawer = (view: any) => {
    const detail = state.detail!
    const task = detail.task
    const started = state.activeTaskId === task.id
    return ui.col({
      pin: { left: 26, top: 0, right: 0, bottom: 0 },
      fill: "bg-base",
      border: "border-strong",
      borderWidth: 1,
      radius: 10,
      scrollY: true,
      pad: 14,
      gap: 10,
    }, [
      ui.row({ justify: "between", align: "center", gap: 6 }, [
        ui.button({
          text: "Tasks",
          icon: "arrow-left",
          size: "small",
          variant: "ghost",
          onPress: view.Handler(closeDrawer),
        }),
        ui.row({ gap: 2, align: "center" }, [
          ui.iconButton({
            icon: "refresh",
            label: "Reload task",
            size: "small",
            variant: "ghost",
            onPress: view.Handler(() => { void openTask(task) }),
          }),
          ui.iconButton({
            icon: "square-arrow-top-right",
            label: "Open in Devcrew",
            size: "small",
            variant: "ghost",
            onPress: view.Handler(() => System.OpenExternal(panelUrl(task))),
          }),
        ]),
      ]),
      ui.row({ gap: 6, align: "center" }, [
        statusDot(task),
        ui.text(task.status.name, { size: 11, color: "text-weak", noWrap: true }),
        task.blocked ? ui.badge({ text: "Blocked", variant: "danger" }) : null,
        ui.spacer(),
        ui.badge({
          text: PRIORITY_LABEL[task.priority] ?? task.priority,
          variant: priorityVariant(task.priority),
        }),
      ].filter(Boolean)),
      ui.text(task.title, { size: 15, weight: "semibold", maxLines: 3 }),
      ui.text([task.featureName, task.projectName].filter(Boolean).join(" · "), { size: 11, color: "text-weak" }),
      ui.row({ gap: 8, align: "center" }, [
        ui.text(task.shortId, { size: 10, color: "text-weaker", mono: true, selectable: true }),
        task.dueDate ? ui.text(`Due ${formatDate(task.dueDate)}`, { size: 10, color: "text-weaker" }) : null,
        Number(task.subtaskCount) > 0
          ? ui.text(`${task.subtaskDoneCount}/${task.subtaskCount} subtasks`, { size: 10, color: "text-weaker" })
          : null,
      ].filter(Boolean)),
      ui.frame({
        direction: "row",
        gap: 6,
        align: "center",
        w: "full",
        pad: 8,
        radius: 6,
        fill: "surface-1",
        border: "border-weak",
        borderWidth: 1,
      }, [
        ui.icon("branch", { size: 11, color: "text-weaker" }),
        ui.text(task.branch ?? "No branch yet", { size: 10, mono: true, color: "text-weak", truncate: true }),
        ui.spacer(),
        ui.iconButton({
          icon: "copy",
          label: "Copy branch name",
          size: "small",
          variant: "ghost",
          onPress: view.Handler(() => { if (task.branch) System.CopyText(task.branch) }),
        }),
      ]),
      ui.row({ gap: 8, align: "center" }, [
        ui.button({
          text: started ? "Started" : state.starting ? "Starting…" : "Start task",
          icon: started ? "check" : "arrow-right",
          size: "small",
          variant: started ? "ghost" : "primary",
          disabled: started || state.starting,
          onPress: view.Handler(() => { void startTask() }),
        }),
        ui.text(
          started
            ? "Task context is ready for this session."
            : task.assigneeName
              ? `Assigned to ${task.assigneeName}`
              : "Unassigned — starting assigns it to you.",
          { size: 10, color: "text-weaker", wrap: true },
        ),
      ]),
      ui.divider({}),
      ui.text("Brief", { size: 10, weight: "semibold", color: "text-weaker", tracking: 0.6 }),
      task.description
        ? ui.markdown({ source: task.description, selectable: true })
        : ui.text("No brief provided for this task.", { size: 12, color: "text-weak" }),
      ui.divider({}),
      ui.row({ justify: "between", align: "center" }, [
        ui.text(`Discussion · ${detail.comments.length}`, { size: 10, weight: "semibold", color: "text-weaker", tracking: 0.6 }),
        ui.text(detail.comments.length ? `latest ${timeAgo(detail.comments[detail.comments.length - 1]!.createdAt)}` : "", {
          size: 9,
          color: "text-weaker",
        }),
      ]),
      detail.comments.length
        ? ui.col({ gap: 10, w: "full" }, detail.comments.slice(-20).map((comment) => commentLine(view, task, comment)))
        : ui.text("No comments yet. Start the conversation below.", { size: 12, color: "text-weak" }),
      ui.col({ gap: 6, w: "full" }, [
        ui.field({
          key: "comment",
          editor: commentEditor,
          placeholder: "Write a comment…",
          multiline: true,
          onSubmit: view.Handler(() => { void postComment() }),
        }),
        ui.row({ gap: 8, align: "center" }, [
          ui.button({
            text: state.posting ? "Posting…" : "Comment",
            icon: "comment",
            size: "small",
            disabled: !commentEditor.Text().trim() || state.posting,
            onPress: view.Handler(() => { void postComment() }),
          }),
          ui.text("Visible to the whole work item", { size: 9, color: "text-weaker" }),
        ]),
      ]),
      ui.divider({}),
      ui.button({
        text: state.showContext ? "Hide task context" : "Show task context",
        icon: state.showContext ? "chevron-down" : "chevron-right",
        size: "small",
        variant: "ghost",
        onPress: view.Handler(() => { state.showContext = !state.showContext; changed.Fire() }),
      }),
      state.showContext && detail.context
        ? ui.markdown({ source: detail.context, selectable: true })
        : null,
      state.error ? ui.text(state.error, { size: 11, color: "status-danger", wrap: true }) : null,
    ].filter(Boolean))
  }

  const renderSignedIn = (view: any) => ui.box({ w: "full", h: "full", fill: "bg-base" }, [
    renderList(view),
    state.detail ? renderDrawer(view) : null,
  ])

  const render = (view: any) => view.Memo(
    "devcrew",
    [
      changed.Version(),
      state.loading,
      state.signedIn,
      state.workspaceId,
      state.workspaces.length,
      state.tasks.length,
      state.detail?.task.id ?? "",
      state.detail?.task.status.id ?? "",
      state.detail?.comments.length ?? 0,
      state.refreshing,
      state.starting,
      state.posting,
      state.showContext,
      state.copied,
      state.error,
      searchEditor.Version(),
      commentEditor.Version(),
    ].join(":"),
    () => {
      if (state.loading) {
        return ui.col({ pad: 18, gap: 8 }, [
          ui.text("Devcrew", { size: 15, weight: "semibold" }),
          ui.text("Loading…", { size: 12, color: "text-weak" }),
        ])
      }
      if (!state.signedIn) return renderSignedOut(view)
      return renderSignedIn(view)
    },
  )

  ctx.AddPanel({ id: "main", title: "Devcrew", render })
  ctx.AddCommand({
    id: "open",
    title: "Devcrew: My tasks",
    slash: { name: "devcrew" },
    run: () => Layout.OpenPanel("main"),
  })
  ctx.AddTitlebarItem({
    id: "open",
    show: () => ({ label: "Devcrew" }),
    run: () => Layout.OpenPanel("main"),
  })

  setInterval(() => {
    if (!state.signedIn || state.loading || state.refreshing) return
    void loadTasks()
  }, 45000)

  void refresh()
})
