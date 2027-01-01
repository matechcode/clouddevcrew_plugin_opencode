import { Plugin } from "@opencode/plugin"
import { DevcrewRpc } from "./rpc.js"

const DEFAULT_API_URL = "https://clouddevcrew.com"
const TOKEN_KEY = "devcrew.token"
const API_URL_KEY = "devcrew.apiUrl"

type Json = Record<string, unknown>

function shortId(value: string): string {
  return value.replace(/-/g, "").slice(0, 8)
}

function text(value: unknown): string {
  return typeof value === "string" ? value : ""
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
      const body = await response.text()
      let payload: unknown = null
      try { payload = body ? JSON.parse(body) : null } catch { payload = null }
      if (!response.ok) {
        const message = payload && typeof payload === "object" && "error" in payload
          ? String((payload as { error: unknown }).error)
          : `Devcrew request failed (${response.status})`
        throw new Error(message)
      }
      return payload as T
    }

    const me = async () => json<{ id: string; name: string; email: string }>(await api("/api/auth/me"))

    const workspaces = async () => {
      const rows = await json<Json[]>(await api("/api/workspaces"))
      return rows.map((row) => ({
        id: text(row.id),
        name: text(row.name),
        accountName: text(row.accountName),
        role: text(row.role),
      }))
    }

    const buildTask = (row: Json, workspace?: Json, projectName?: string, featureName?: string) => {
      const status = (row.status as Json | undefined) ?? {}
      return {
        id: text(row.id),
        shortId: shortId(text(row.id)),
        title: text(row.title),
        description: text(row.description),
        featureName: featureName ?? text(row.featureName),
        projectId: text(row.projectId),
        projectName: projectName ?? text(row.projectName),
        workspaceId: text(workspace?.id ?? row.workspaceId),
        workspaceName: text(workspace?.name ?? row.workspaceName),
        status: {
          id: text(status.id ?? row.statusId),
          name: text(status.name) || "Unknown",
          category: text(status.category) || "todo",
          color: text(status.color) || "#64748b",
        },
        priority: text(row.priority) || "none",
        assigneeName: row.assigneeName ? text(row.assigneeName) : null,
        dueDate: row.dueDate ? text(row.dueDate) : null,
        commentCount: Number(row.commentCount ?? 0),
        subtaskCount: Number(row.subtaskCount ?? 0),
        subtaskDoneCount: Number(row.subtaskDoneCount ?? 0),
        blocked: Boolean(row.blocked),
        plannerFlag: text(row.plannerFlag) || "none",
        branch: `agent/${shortId(text(row.id))}`,
      }
    }

    const listTasks = async (workspaceId?: string) => {
      const user = await me()
      const allWorkspaces = await workspaces()
      const selected = workspaceId
        ? allWorkspaces.filter((workspace) => workspace.id === workspaceId)
        : allWorkspaces
      const tasks: ReturnType<typeof buildTask>[] = []
      for (const workspace of selected) {
        const detail = await json<Json>(await api(`/api/workspaces/${workspace.id}`))
        const projectNames = new Map<string, string>()
        for (const project of (detail.projects as Json[] | undefined) ?? []) {
          projectNames.set(text(project.id), text(project.name))
        }
        const rows = await json<Json[]>(await api(`/api/workspaces/${workspace.id}/tasks?assigneeId=${encodeURIComponent(user.id)}`))
        for (const row of rows) {
          tasks.push(buildTask(row, workspace, projectNames.get(text(row.projectId)), text(row.featureName)))
        }
      }
      return tasks
    }

    const commentsFor = async (taskId: string) => {
      const activity = await json<Json>(await api(`/api/tasks/${taskId}/activity`)).catch(() => ({} as Json))
      return Array.isArray(activity.conversation) ? activity.conversation as Json[] : []
    }

    const taskContext = async (taskId: string, task: Json, project: Json) => {
      const parent = task.parent as { title?: string; description?: string } | null | undefined
      const comments = await commentsFor(taskId)
      const payloads = comments.flatMap((comment) => (
        Array.isArray(comment.payloads) ? comment.payloads as Json[] : []
      ))
      const lines = [
        `Devcrew task #${shortId(text(task.id) || taskId)} - ${text(task.title)}`,
        project.name ? `Project: ${text(project.name)}` : "",
        project.repoUrl ? `Repository: ${text(project.repoUrl)}` : "",
        `Status: ${text((task.status as Json | undefined)?.name)}`,
        parent?.title ? `Parent task: ${parent.title}` : "",
        parent?.description ? `Parent brief:\n${parent.description}` : "",
        task.description ? `Brief:\n${text(task.description)}` : "",
        payloads.length
          ? `API examples:\n${payloads.map((payload) => (
            payload.kind === "request"
              ? `${text(payload.method)} ${text(payload.url)}\n${text(payload.body)}`
              : `Response ${text(payload.statusCode)}\n${text(payload.body)}`
          )).join("\n\n")}`
          : "",
        comments.length
          ? `Recent discussion:\n${comments.slice(-8).map((comment) => `${text(comment.authorName)}: ${text(comment.body)}`).join("\n")}`
          : "",
      ].filter(Boolean)
      return lines.join("\n\n")
    }

    const getTask = async (taskId: string) => {
      const row = await json<Json>(await api(`/api/tasks/${taskId}`))
      const project = row.projectId
        ? await json<Json>(await api(`/api/projects/${text(row.projectId)}`)).catch(() => ({} as Json))
        : ({} as Json)
      const workspace = project.workspaceId
        ? (await workspaces()).find((entry) => entry.id === text(project.workspaceId))
        : undefined
      const comments = await commentsFor(taskId)
      const context = await taskContext(taskId, row, project)
      return {
        task: buildTask(row, workspace, text(project.name), text(row.featureName)),
        context,
        comments: comments.map((comment) => ({
          id: text(comment.id),
          authorName: text(comment.authorName),
          authorKind: text(comment.authorKind) || "human",
          body: text(comment.body),
          createdAt: text(comment.createdAt),
          taskTitle: text(comment.taskTitle),
        })),
      }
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
        const deviceCode = text((input as Json).deviceCode)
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
      "workspaces.list": async () => ({ workspaces: await workspaces() }),
      "tasks.list": async (input) => {
        const workspaceId = text((input as Json).workspaceId) || undefined
        return { tasks: await listTasks(workspaceId), refreshedAt: new Date().toISOString() }
      },
      "tasks.get": async (input) => getTask(text((input as Json).taskId)),
      "tasks.start": async (input) => {
        const taskId = text((input as Json).taskId)
        const row = await json<Json>(await api(`/api/tasks/${taskId}`))
        if (!row.assigneeId) {
          const user = await me()
          await api(`/api/tasks/${taskId}`, {
            method: "PATCH",
            body: JSON.stringify({ assigneeId: user.id }),
          })
        }
        const detail = await getTask(taskId)
        return { task: detail.task, context: detail.context }
      },
      "comments.post": async (input) => {
        const data = input as Json
        await api(`/api/tasks/${text(data.taskId)}/comments`, {
          method: "POST",
          body: JSON.stringify({ body: text(data.body) }),
        })
        return { ok: true }
      },
    })
  },
})
