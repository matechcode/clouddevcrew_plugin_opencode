import { Plugin } from "@opencode/plugin"
import { DevcrewRpc } from "./rpc.js"

const DEFAULT_API_URL = "https://clouddevcrew.com"
const TOKEN_KEY = "devcrew.token"
const API_URL_KEY = "devcrew.apiUrl"

type Json = Record<string, unknown>

function shortId(value: string): string {
  return value.replace(/-/g, "").slice(0, 8)
}

export default Plugin.define({
  id: "devcrew",

  async setup(ctx) {
    const configured = typeof ctx.options.apiUrl === "string" ? ctx.options.apiUrl : ""
    const storedUrl = await ctx.storage.get(API_URL_KEY)
    const apiUrl = (configured || (typeof storedUrl === "string" ? storedUrl : "") || DEFAULT_API_URL).replace(/\/+$/, "")
    if (configured) await ctx.storage.set(API_URL_KEY, apiUrl)

    const token = async (): Promise<string> => {
      const value = await ctx.storage.get(TOKEN_KEY)
      return typeof value === "string" ? value : ""
    }

    const clearToken = async () => {
      await ctx.storage.set(TOKEN_KEY, "")
    }

    const api = async (path: string, init: RequestInit = {}, authenticated = true): Promise<Response> => {
      const headers = new Headers(init.headers)
      if (authenticated) {
        const value = await token()
        if (!value) throw new Error("Sign in to Devcrew first")
        headers.set("authorization", `Bearer ${value}`)
      }
      if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json")
      const response = await fetch(`${apiUrl}${path}`, { ...init, headers })
      if (response.status === 401 && authenticated) await clearToken()
      return response
    }

    const json = async <T = Json>(response: Response): Promise<T> => {
      const text = await response.text()
      let payload: unknown = null
      try { payload = text ? JSON.parse(text) : null } catch { payload = null }
      if (!response.ok) {
        const message = payload && typeof payload === "object" && "error" in payload
          ? String((payload as { error: unknown }).error)
          : `Devcrew request failed (${response.status})`
        throw new Error(message)
      }
      return payload as T
    }

    const me = async () => json<{ id: string; name: string; email: string }>(await api("/api/auth/me"))

    const buildTask = (row: Json, workspace?: Json, projectName?: string) => {
      const status = (row.status as Json | undefined) ?? {}
      return {
        id: String(row.id ?? ""),
        title: String(row.title ?? ""),
        description: String(row.description ?? ""),
        status: {
          id: String(status.id ?? row.statusId ?? ""),
          name: String(status.name ?? "Unknown"),
          category: String(status.category ?? "todo"),
          color: String(status.color ?? "#64748b"),
        },
        priority: String(row.priority ?? "none"),
        assigneeName: row.assigneeName ? String(row.assigneeName) : null,
        projectId: String(row.projectId ?? ""),
        projectName: projectName ?? String(row.projectName ?? ""),
        workspaceId: String(workspace?.id ?? row.workspaceId ?? ""),
        workspaceName: String(workspace?.name ?? row.workspaceName ?? ""),
        branch: `agent/${shortId(String(row.id ?? ""))}`,
      }
    }

    const listTasks = async () => {
      const user = await me()
      const workspaces = await json<Array<Json>>(await api("/api/workspaces"))
      const tasks: ReturnType<typeof buildTask>[] = []
      for (const workspace of workspaces) {
        const workspaceId = String(workspace.id ?? "")
        const detail = await json<Json>(await api(`/api/workspaces/${workspaceId}`))
        const projectNames = new Map<string, string>()
        for (const project of (detail.projects as Json[] | undefined) ?? []) {
          projectNames.set(String(project.id ?? ""), String(project.name ?? ""))
        }
        const rows = await json<Json[]>(await api(`/api/workspaces/${workspaceId}/tasks?assigneeId=${encodeURIComponent(user.id)}`))
        for (const row of rows) {
          tasks.push(buildTask(row, workspace, projectNames.get(String(row.projectId ?? ""))))
        }
      }
      return tasks
    }

    const taskContext = async (taskId: string) => {
      const task = await json<Json>(await api(`/api/tasks/${taskId}`))
      const activity = await json<Json>(await api(`/api/tasks/${taskId}/activity`)).catch(() => ({} as Json))
      const project = task.projectId
        ? await json<Json>(await api(`/api/projects/${String(task.projectId)}`)).catch(() => ({} as Json))
        : {} as Json
      const parent = task.parent as { title?: string; description?: string } | null | undefined
      const comments = Array.isArray(activity.conversation) ? activity.conversation as Json[] : []
      const payloads = comments.flatMap((comment) => (
        Array.isArray(comment.payloads) ? comment.payloads as Json[] : []
      ))
      const lines = [
        `Devcrew task #${shortId(String(task.id ?? taskId))} — ${String(task.title ?? "")}`,
        project.name ? `Project: ${String(project.name)}` : "",
        project.repoUrl ? `Repository: ${String(project.repoUrl)}` : "",
        `Status: ${String((task.status as Json | undefined)?.name ?? "")}`,
        parent?.title ? `Parent task: ${parent.title}` : "",
        parent?.description ? `Parent brief:\n${parent.description}` : "",
        task.description ? `Brief:\n${String(task.description)}` : "",
        payloads.length
          ? `API examples:\n${payloads.map((payload) => {
            if (payload.kind === "request") {
              return `${String(payload.method)} ${String(payload.url)}\n${String(payload.body ?? "")}`
            }
            return `Response ${String(payload.statusCode)}\n${String(payload.body ?? "")}`
          }).join("\n\n")}`
          : "",
        comments.length
          ? `Recent discussion:\n${comments.slice(-8).map((comment) => `${String(comment.authorName)}: ${String(comment.body)}`).join("\n")}`
          : "",
      ].filter(Boolean)
      return lines.join("\n\n")
    }

    await ctx.rpc.register(DevcrewRpc, {
      "auth.start": async (input) => {
        const response = await api("/api/plugin/device/start", {
          method: "POST",
          body: JSON.stringify({ name: (input as Json).name ?? "OpenCode" }),
        }, false)
        return json(response)
      },
      "auth.poll": async (input) => {
        const deviceCode = String((input as Json).deviceCode ?? "")
        const response = await api("/api/plugin/device/token", {
          method: "POST",
          body: JSON.stringify({ deviceCode }),
        }, false)
        if (response.status === 202) return { status: "pending" }
        const payload = await json<{ status: string; token: string; user: Json }>(response)
        if (payload.token) await ctx.storage.set(TOKEN_KEY, payload.token)
        return payload
      },
      "auth.status": async () => {
        if (!(await token())) return { signedIn: false, apiUrl }
        try {
          const user = await me()
          return { signedIn: true, user, apiUrl }
        } catch {
          return { signedIn: false, apiUrl }
        }
      },
      "auth.logout": async () => {
        await clearToken()
        return { ok: true }
      },
      "tasks.list": async () => ({ tasks: await listTasks() }),
      "tasks.start": async (input) => {
        const taskId = String((input as Json).taskId ?? "")
        const task = await json<Json>(await api(`/api/tasks/${taskId}`))
        if (!task.assigneeId) {
          const user = await me()
          await api(`/api/tasks/${taskId}`, {
            method: "PATCH",
            body: JSON.stringify({ assigneeId: user.id }),
          })
        }
        const context = await taskContext(taskId)
        return { task: buildTask(task), context }
      },
      "comments.post": async (input) => {
        const data = input as Json
        await api(`/api/tasks/${String(data.taskId)}/comments`, {
          method: "POST",
          body: JSON.stringify({ body: String(data.body ?? "") }),
        })
        return { ok: true }
      },
    })
  },
})
