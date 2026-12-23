/** Link to the combined candidate page. Client-safe (no server imports). */
export const personHref = (email: string) => `/admin/people/${encodeURIComponent(email.trim().toLowerCase())}`;
