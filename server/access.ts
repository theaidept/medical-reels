/** SQL: may this user open project `p`? A team's video belongs to its current members, a personal one only to its owner. */
export const canOpen = (user: string) =>
  `(case when p.team_id is null then p.user_id = ${user} else exists (select 1 from team_members m where m.team_id = p.team_id and m.user_id = ${user}) end)`;
