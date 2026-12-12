declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			session: import('$lib/server/session').SessionRecord | null;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
