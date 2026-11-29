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
}

export const OWNED_ROOMS = {
	peers: { puppets: true },
	"dm-mirror": { puppets: false },
	general: { puppets: true },
	landings: { puppets: false },
	"owner-asks": { puppets: false },
	"owner-asks-answered": { puppets: false },
	ops: { puppets: false },
	"bug-triage": { puppets: false },
} as const satisfies Record<string, RoomDef>;

export type OwnedAlias = keyof typeof OWNED_ROOMS;

export const OWNED_ALIASES = Object.keys(OWNED_ROOMS) as OwnedAlias[];
/** A room as people name it, `#alias`. */
export const roomLabel = (alias: OwnedAlias): string => `#${alias}`;

/** The rooms every puppet is in, in table order. */
export const PUPPET_ROOMS = OWNED_ALIASES.filter((alias) => OWNED_ROOMS[alias].puppets);

/** The owner's power level in every owned room: enough to notify the room, kick, pin and set topics. */
export const OWNER_POWER = 100;
