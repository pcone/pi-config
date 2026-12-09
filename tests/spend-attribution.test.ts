/**
 * The spend attribution resolver (extensions/lib/spend-attribution.ts): class, seat, role and
 * work order of a process. Each env is passed explicitly, so the suite's own depth stamp
 * (.env.test) does not reach the rows.
 */
import { describe, expect, it } from "bun:test";
import {
	BadSessionName,
	MissingSpendRole,
	UnstampedSubagent,
	attributionOf,
	childAttribution,
	classOf,
	seatWoOf,
} from "../extensions/lib/spend-attribution.ts";

const SID = "0f1e2d3c-4b5a-4968-8777-665544332211";
const CHILD = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const STAMPED = { PI_SPEND_SEAT: "owner-seat", PI_SPEND_WORK_ORDER: "WO-prior" };
const SUB = { PI_SUBAGENT_DEPTH: "1", ...STAMPED };

const top = (env: NodeJS.ProcessEnv, sessionName: string | undefined = undefined) => ({ env, sessionName, sid: SID });

describe("classOf", () => {
	it("is subagent at depth 1 whatever the input said", () => {
		expect(classOf({ PI_SUBAGENT_DEPTH: "1" }, "owner")).toBe("subagent");
	});

	it("is seat for a stamped headless run, so typed input does not promote it to owner", () => {
		expect(classOf({ PI_SPEND_SEAT: "chat-review" }, "owner")).toBe("seat");
	});

	it("is the input's class otherwise", () => {
		expect(classOf({}, "seat")).toBe("seat");
		expect(classOf({}, "owner")).toBe("owner");
	});

	it("reads an empty stamp as unset", () => {
		expect(classOf({ PI_SPEND_SEAT: "" }, "owner")).toBe("owner");
	});
});

describe("seatWoOf", () => {
	it("takes the seat and work order from the stamps", () => {
		expect(seatWoOf({ env: { PI_SPEND_SEAT: "a", PI_SPEND_WORK_ORDER: "WO-x" }, sessionName: undefined, sid: CHILD })).toEqual({ seat: "a", wo: "WO-x" });
	});

	it("gives a null work order when the stamp is absent", () => {
		expect(seatWoOf({ env: { PI_SPEND_SEAT: "a" }, sessionName: undefined, sid: CHILD })).toEqual({ seat: "a", wo: null });
	});

	it("throws UnstampedSubagent naming PI_SPEND_SEAT for a subagent with no seat stamp", () => {
		const err = (() => { try { seatWoOf({ env: { PI_SUBAGENT_DEPTH: "1" }, sessionName: undefined, sid: CHILD }); } catch (e) { return e; } })();
		expect(err).toBeInstanceOf(UnstampedSubagent);
		expect((err as Error).message).toContain("PI_SPEND_SEAT");
	});

	it("names a top-level session by its slugged session name", () => {
		expect(seatWoOf(top({}, "My Session"))).toEqual({ seat: "my-session", wo: null });
	});

	it("names an unnamed top-level session pi-<session id>", () => {
		expect(seatWoOf(top({}))).toEqual({ seat: `pi-${SID}`, wo: null });
	});

	it("lets PI_PEER_NAME win over the session name", () => {
		expect(seatWoOf(top({ PI_PEER_NAME: "given" }, "My Session"))).toEqual({ seat: "given", wo: null });
	});

	it("throws BadSessionName for a session name that slugs to nothing", () => {
		const err = (() => { try { seatWoOf(top({}, "!!!")); } catch (e) { return e; } })();
		expect(err).toBeInstanceOf(BadSessionName);
		expect((err as Error).message).toContain('"!!!" slugs to nothing');
	});
});

describe("attributionOf", () => {
	it("gives a top-level row its class as role and no work order", () => {
		expect(attributionOf({ ...top({}, "Seat"), inputClass: "owner" })).toEqual({ seat: "seat", role: "owner", wo: null });
	});

	it("gives a stamped row its PI_SPEND_ROLE as role", () => {
		expect(attributionOf({ ...top({ ...SUB, PI_SPEND_ROLE: "implement" }), inputClass: "seat" })).toEqual({
			seat: "owner-seat",
			role: "implement",
			wo: "WO-prior",
		});
	});

	it("throws MissingSpendRole when the seat is stamped without a role", () => {
		expect(() => attributionOf({ ...top({ PI_SPEND_SEAT: "chat-review" }), inputClass: "seat" })).toThrow(MissingSpendRole);
	});

	it("gives the seat and work order seatWoOf gives for the same input", () => {
		const inputs: Array<ReturnType<typeof top> & { inputClass: "seat" | "owner" }> = [
			{ ...top({}, "My Session"), inputClass: "seat" },
			{ ...top({}), inputClass: "owner" },
			{ ...top({ PI_PEER_NAME: "given" }, "My Session"), inputClass: "seat" },
			{ ...top({ ...SUB, PI_SPEND_ROLE: "implement" }), inputClass: "seat" },
			{ ...top({ PI_SPEND_SEAT: "chat-review", PI_SPEND_ROLE: "analysis" }), inputClass: "owner" },
		];
		for (const input of inputs) {
			const a = attributionOf(input);
			const s = seatWoOf(input);
			expect({ seat: a.seat, wo: a.wo }).toEqual(s);
		}
	});
});

describe("childAttribution", () => {
	const dispatcher = top({ PI_SPEND_SEAT: "owner-seat", PI_SPEND_WORK_ORDER: "WO-prior", PI_SUBAGENT_DEPTH: "1" });

	it("takes the child's seat from the dispatcher and its role from the agent", () => {
		expect(childAttribution(dispatcher, "implement", { kind: "inherit" })).toEqual({ seat: "owner-seat", role: "implement", wo: "WO-prior" });
	});

	it("gives a declared workOrderPath its stem, over the dispatcher's own work order", () => {
		expect(childAttribution(dispatcher, "implement", { kind: "declared", workOrderPath: "work-orders/WO-spend-why.md" })).toEqual({
			seat: "owner-seat",
			role: "implement",
			wo: "WO-spend-why",
		});
	});

	it("gives null when nothing is declared and the dispatcher has no work order", () => {
		expect(childAttribution(top({}, "Seat"), "scout", { kind: "inherit" })).toEqual({ seat: "seat", role: "scout", wo: null });
	});

	it("gives a resume the persisted work order, null included", () => {
		expect(childAttribution(dispatcher, "implement", { kind: "persisted", workOrder: "WO-kept" }).wo).toBe("WO-kept");
		expect(childAttribution(dispatcher, "implement", { kind: "persisted", workOrder: null }).wo).toBeNull();
	});

	it("gives a grandchild its dispatcher's seat, from PI_SPEND_SEAT", () => {
		expect(childAttribution(top({ ...SUB, PI_SPEND_SEAT: "a" }), "review-code", { kind: "inherit" }).seat).toBe("a");
	});

	it("throws BadSessionName for a dispatcher whose session name piPeerName rejects", () => {
		expect(() => childAttribution(top({}, "!!!"), "implement", { kind: "inherit" })).toThrow(BadSessionName);
	});
});
