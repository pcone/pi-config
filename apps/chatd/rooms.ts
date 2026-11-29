/**
 * The one table of rooms chatd owns (docs/design/chat.md § Rooms): the single
 * record of which rooms exist and what each is. `OwnedRooms.ensureRooms` finds or
 * creates each by alias as `@pi-system` with the owner invited and at power 100
 * (015/42). A room joins the table here and nowhere else; code that needs one
 * asks `Core.roomId(alias)`, which throws for an alias the table lacks.
 */

export interface RoomDef {
	/** Every puppet is joined here wherever it is joined to `#peers`: a hello and the start's reconcile. */
	puppets: boolean;
	/** A hello lifts a ban on its puppet here (`#peers` only, 015/40). Elsewhere a banned puppet is skipped and `#ops` is told. */
	liftsBan: boolean;
	/** Who posts: `system` rooms are `@pi-system`'s alone (a session's send is refused); in a `sessions` room any session posts. A send joins a non-member only to a `sessions` room with `puppets: false` (`joinsByNeed`). */
	posters: "system" | "sessions";
	/** The seats (peer names) pushed every message in this room, mentioned or not (`classify`). */
	pushAll: readonly string[];
}

export const OWNED_ROOMS = {
	peers: { puppets: true, liftsBan: true, posters: "sessions", pushAll: [] },
	"dm-mirror": { puppets: false, liftsBan: false, posters: "system", pushAll: [] },
	general: { puppets: true, liftsBan: false, posters: "sessions", pushAll: [] },
	landings: { puppets: false, liftsBan: false, posters: "sessions", pushAll: [] },
	"owner-asks": { puppets: false, liftsBan: false, posters: "system", pushAll: [] },
	"owner-asks-answered": { puppets: false, liftsBan: false, posters: "system", pushAll: [] },
	ops: { puppets: false, liftsBan: false, posters: "system", pushAll: [] },
	"bug-triage": { puppets: false, liftsBan: false, posters: "sessions", pushAll: ["bug-triage"] },
} as const satisfies Record<string, RoomDef>;

export type OwnedAlias = keyof typeof OWNED_ROOMS;

export const OWNED_ALIASES = Object.keys(OWNED_ROOMS) as OwnedAlias[];
/** A room as people name it, `#alias`. */
export const roomLabel = (alias: OwnedAlias): string => `#${alias}`;

/** The rooms a puppet is in without asking: every `puppets` room, and each room that pushes it every message. */
export const roomsOf = (peer: string): OwnedAlias[] => OWNED_ALIASES.filter((alias) => OWNED_ROOMS[alias].puppets || (OWNED_ROOMS[alias].pushAll as readonly string[]).includes(peer));

/** The seats a room pushes every message to. */
export const pushAllOf = (alias: OwnedAlias): readonly string[] => OWNED_ROOMS[alias].pushAll;

/** A send joins a session to this room: a `sessions` room that no hello puts it in. Elsewhere a missing member is a broken invariant. */
export const joinsByNeed = (alias: OwnedAlias): boolean => OWNED_ROOMS[alias].posters === "sessions" && !OWNED_ROOMS[alias].puppets;

/** The owner's power level in every owned room: enough to notify the room, kick, pin and set topics. */
export const OWNER_POWER = 100;
