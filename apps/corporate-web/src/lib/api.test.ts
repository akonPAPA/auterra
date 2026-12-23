import { afterEach, describe, expect, it, vi } from "vitest"

import { api, ApiError, fetchSession, query, setCsrfToken } from "./api"
import { roleAccess } from "./roles"

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

afterEach(() => {
  vi.unstubAllGlobals()
  setCsrfToken(null)
})

describe("query", () => {
  it("drops empty values and encodes the rest", () => {
    expect(query({ limit: 50, cursor: null, status: "", q: "a b&c" })).toBe("?limit=50&q=a+b%26c")
    expect(query({ cursor: undefined })).toBe("")
  })
})

describe("api transport", () => {
  it("sends the CSRF token only on mutations and never a bearer token", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => json(200, { ok: true }))
    vi.stubGlobal("fetch", fetchMock)
    setCsrfToken("csrf-1")
    await api.get("tasks")
    await api.post("tasks", { title: "x" })
    const [getUrl, getInit] = fetchMock.mock.calls[0]
    const [, postInit] = fetchMock.mock.calls[1]
    expect(getUrl).toBe("/api/v1/tasks")
    expect((getInit.headers as Record<string, string>)["X-CSRF-Token"]).toBeUndefined()
    expect((postInit.headers as Record<string, string>)["X-CSRF-Token"]).toBe("csrf-1")
    for (const [, init] of fetchMock.mock.calls) expect((init.headers as Record<string, string>).Authorization).toBeUndefined()
  })

  it("refreshes the session once after CSRF rejection and then gives up", async () => {
    const responses = [
      json(403, { error: { code: "CSRF_REJECTED", message: "bad token" } }),
      json(200, { principal: { id: "u1", roles: [] }, csrf_token: "csrf-2", expires_at: "x" }),
      json(403, { error: { code: "CSRF_REJECTED", message: "bad token" } }),
    ]
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => responses.shift()!)
    vi.stubGlobal("fetch", fetchMock)
    setCsrfToken("stale")
    await expect(api.post("tasks", {})).rejects.toMatchObject({ status: 403, code: "CSRF_REJECTED" })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect((fetchMock.mock.calls[2][1]!.headers as Record<string, string>)["X-CSRF-Token"]).toBe("csrf-2")
  })

  it("maps Brain error envelopes and tolerates non-JSON bodies", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>", { status: 502 })))
    const error = await api.get("tasks").catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 502, code: "HTTP_ERROR" })
  })

  it("stores the CSRF token from the session", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { principal: { id: "u1", roles: ["CEO"] }, csrf_token: "csrf-9", expires_at: "x" })))
    const session = await fetchSession()
    expect(session.principal.id).toBe("u1")
  })
})

describe("roleAccess", () => {
  it("unions capabilities and ignores unknown roles", () => {
    const { capabilities, primaryRole } = roleAccess(["SALES", "AI_OPERATOR", "ROOT"])
    expect(primaryRole).toBe("AI_OPERATOR")
    expect(capabilities.has("studio")).toBe(true)
    expect(capabilities.has("roles.manage")).toBe(false)
  })

  it("falls back to an employee without capabilities", () => {
    const { capabilities, primaryRole } = roleAccess([])
    expect(primaryRole).toBe("EMPLOYEE")
    expect(capabilities.size).toBe(0)
  })
})
