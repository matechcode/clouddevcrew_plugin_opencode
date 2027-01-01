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
const array = (items: unknown) => ({ type: "array", items })

const user = object({
  id: string,
  name: string,
  email: string,
}, ["id", "name", "email"])

const task = object({
  id: string,
  title: string,
  description: string,
  status: object({
    id: string,
    name: string,
    category: string,
    color: string,
  }),
  priority: string,
  assigneeName: { type: ["string", "null"] },
  projectId: string,
  projectName: string,
  workspaceId: string,
  workspaceName: string,
  branch: { type: ["string", "null"] },
}, ["id", "title", "projectId"])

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
    "tasks.list": {
      input: object({}),
      output: object({
        tasks: array(task),
      }, ["tasks"]),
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
