import { Rpc } from "@opencode/plugin/rpc"

const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
})

const string = { type: "string" }
const number = { type: "number" }
const boolean = { type: "boolean" }
const nullableString = { type: ["string", "null"] }
const array = (items: unknown) => ({ type: "array", items })

const user = object({
  id: string,
  name: string,
  email: string,
}, ["id", "name", "email"])

const workspace = object({
  id: string,
  name: string,
  accountName: string,
  role: string,
}, ["id", "name"])

const task = object({
  id: string,
  shortId: string,
  title: string,
  description: string,
  featureName: string,
  projectId: string,
  projectName: string,
  workspaceId: string,
  workspaceName: string,
  status: object({
    id: string,
    name: string,
    category: string,
    color: string,
  }),
  priority: string,
  assigneeName: nullableString,
  dueDate: nullableString,
  commentCount: number,
  subtaskCount: number,
  subtaskDoneCount: number,
  blocked: boolean,
  plannerFlag: string,
  branch: nullableString,
}, ["id", "shortId", "title", "projectId", "workspaceId"])

const comment = object({
  id: string,
  authorName: string,
  authorKind: string,
  body: string,
  createdAt: string,
  taskTitle: string,
}, ["id", "body"])

export const DevcrewRpc = Rpc.define({
  id: "devcrew",
  methods: {
    "auth.start": {
      input: object({ name: string }),
      output: object({
        deviceCode: string,
        userCode: string,
        verificationUrl: string,
        expiresIn: number,
        interval: number,
      }, ["deviceCode", "userCode", "verificationUrl", "expiresIn", "interval"]),
      errors: {},
    },
    "auth.poll": {
      input: object({ deviceCode: string }, ["deviceCode"]),
      output: object({
        status: string,
        token: string,
        user,
      }, ["status"]),
      errors: {},
    },
    "auth.status": {
      input: object({}),
      output: object({
        signedIn: boolean,
        user,
        apiUrl: string,
      }, ["signedIn", "apiUrl"]),
      errors: {},
    },
    "auth.logout": {
      input: object({}),
      output: object({ ok: boolean }, ["ok"]),
      errors: {},
    },
    "workspaces.list": {
      input: object({}),
      output: object({ workspaces: array(workspace) }, ["workspaces"]),
      errors: {},
    },
    "tasks.list": {
      input: object({ workspaceId: string }),
      output: object({
        tasks: array(task),
        refreshedAt: string,
      }, ["tasks", "refreshedAt"]),
      errors: {},
    },
    "tasks.get": {
      input: object({ taskId: string }, ["taskId"]),
      output: object({
        task,
        context: string,
        comments: array(comment),
      }, ["task", "context", "comments"]),
      errors: {},
    },
    "tasks.start": {
      input: object({ taskId: string }, ["taskId"]),
      output: object({
        task,
        context: string,
      }, ["task", "context"]),
      errors: {},
    },
    "comments.post": {
      input: object({
        taskId: string,
        body: string,
      }, ["taskId", "body"]),
      output: object({ ok: boolean }, ["ok"]),
      errors: {},
    },
  },
  events: {},
})
