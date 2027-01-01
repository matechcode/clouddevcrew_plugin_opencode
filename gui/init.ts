import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

type User = { id: string; name: string; email: string }
type Task = {
  id: string
  title: string
  projectName: string
  workspaceName: string
  status: { name: string; color: string }
  priority: string
  branch: string | null
}

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const System = ctx.GetService("System")
  const Layout = ctx.GetService("Layout")
  const changed = ctx.CreateSignal()

  const state = {
    loading: true,
    signedIn: false,
    apiUrl: "",
    user: null as User | null,
    device: null as null | { userCode: string; verificationUrl: string; deviceCode: string },
    tasks: [] as Task[],
    active: null as null | { task: Task; context: string },
    error: "",
    copied: false,
  }

  const rpc = async (method: string, input: Record<string, unknown> = {}) => {
    const result = await Server.RpcAsync("devcrew", method, input)
    if (!result.ok) throw new Error(String(result.error ?? "Devcrew request failed"))
    const body = result.json as Record<string, unknown> | undefined
    const output = body && typeof body.output === 'object' && body.output !== null
      ? body.output as Record<string, unknown>
      : body
    return (output ?? {}) as Record<string, unknown>
  }

  const refresh = async () => {
    try {
      const status = await rpc("auth.status")
      state.apiUrl = String(status.apiUrl ?? "")
      state.signedIn = Boolean(status.signedIn)
      state.user = (status.user as User | undefined) ?? null
      state.tasks = state.signedIn
        ? (await rpc("tasks.list")).tasks as Task[]
        : []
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

  const refreshTasks = async () => {
    if (!state.signedIn) return
    try {
      state.tasks = (await rpc("tasks.list")).tasks as Task[]
      state.error = ""
    } catch (error) {
      state.error = error instanceof Error ? error.message : "Could not load tasks"
    } finally {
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

  const startTask = async (task: Task) => {
    try {
      const result = await rpc("tasks.start", { taskId: task.id })
      state.active = { task: result.task as Task, context: String(result.context ?? "") }
      state.error = ""
    } catch (error) {
      state.error = error instanceof Error ? error.message : "Could not start task"
    } finally {
      changed.Fire()
    }
  }

  const signOut = async () => {
    await rpc("auth.logout")
    state.active = null
    state.device = null
    await refresh()
  }

  const render = (view: any) => view.Memo(
    "devcrew",
    `${changed.Version()}:${state.loading}:${state.signedIn}:${state.tasks.length}:${state.active?.task.id ?? ""}`,
    () => {
      if (state.loading) {
        return ui.col({ pad: 16, gap: 8 }, [
          ui.text("Devcrew", { size: 14, weight: "semibold" }),
          ui.text("Loading…", { size: 12, color: "text-weak" }),
        ])
      }

      if (!state.signedIn) {
        if (state.device) {
          return ui.col({ pad: 16, gap: 10 }, [
            ui.text("Approve this device", { size: 14, weight: "semibold" }),
            ui.text("1. Open the Devcrew device page:", { size: 12, color: "text-weak" }),
            ui.text(state.device.verificationUrl, { size: 11, color: "text-weak", selectable: true }),
            ui.row({ gap: 8 }, [
              ui.button({
                text: "Open device page",
                size: "small",
                onPress: view.Handler(() => System.OpenExternal(state.device!.verificationUrl)),
              }),
              ui.button({
                text: "Copy code",
                size: "small",
                variant: "ghost",
                onPress: view.Handler(copyCode),
              }),
            ]),
            ui.text("2. Sign in if asked, then enter this code:", { size: 12, color: "text-weak" }),
            ui.text(state.copied ? `${state.device.userCode}  ·  Copied` : state.device.userCode || "Waiting for code…", { size: 20, weight: "bold" }),
            ui.text("3. Approve the device, then return here.", { size: 12, color: "text-weak" }),
            ui.row({ gap: 8 }, [
              ui.button({
                text: "I approved it",
                size: "small",
                onPress: view.Handler(() => { void poll() }),
              }),
              ui.button({
                text: "Back",
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => {
                  state.device = null
                  state.error = ""
                  changed.Fire()
                }),
              }),
            ]),
            state.error ? ui.text(state.error, { size: 11, color: "status-danger" }) : null,
          ].filter(Boolean))
        }
        return ui.col({ pad: 16, gap: 10 }, [
          ui.text("Devcrew", { size: 14, weight: "semibold" }),
          ui.text("See your tasks and keep them updated without leaving OpenCode.", { size: 12, color: "text-weak" }),
          ui.button({
            text: "Sign in to Devcrew",
            onPress: view.Handler(() => { void signIn() }),
          }),
          state.error ? ui.text(state.error, { size: 11, color: "status-danger" }) : null,
        ].filter(Boolean))
      }

      return ui.col({ pad: 16, gap: 10 }, [
        ui.row({ justify: "between", align: "center" }, [
          ui.text("Devcrew", { size: 14, weight: "semibold" }),
          ui.row({ gap: 6 }, [
            ui.button({ text: "Refresh", size: "small", onPress: view.Handler(() => { void refreshTasks() }) }),
            ui.button({ text: "Sign out", size: "small", variant: "ghost", onPress: view.Handler(() => { void signOut() }) }),
          ]),
        ]),
        ui.text(state.user?.email ?? "", { size: 11, color: "text-weak" }),
        state.tasks.length === 0
          ? ui.text("No assigned tasks. Assign one in Devcrew, then click Refresh.", { size: 12, color: "text-weak" })
          : ui.text(`${state.tasks.length} assigned task${state.tasks.length === 1 ? "" : "s"}`, { size: 11, color: "text-weak" }),
        ...state.tasks.slice(0, 40).map((task) => ui.button({
          text: `${task.title} · ${task.projectName || task.workspaceName}`,
          size: "small",
          variant: state.active?.task.id === task.id ? "primary" : "ghost",
          onPress: view.Handler(() => { void startTask(task) }),
        })),
        state.error ? ui.text(state.error, { size: 11, color: "status-danger" }) : null,
        state.active ? ui.col({ gap: 6 }, [
          ui.text("Active task", { size: 11, color: "text-weak" }),
          ui.text(state.active.task.title, { size: 13, weight: "semibold" }),
          ui.text(`Branch: ${state.active.task.branch ?? "n/a"}`, { size: 11, color: "text-weak" }),
          ui.markdown({ source: state.active.context, selectable: true }),
        ]) : null,
      ].filter(Boolean))
    },
  )

  ctx.AddPanel({
    id: "main",
    title: "Devcrew",
    render,
  })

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

  void refresh()
})
