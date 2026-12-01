/** The title and description of a 街の人 page (#835): from the person's own words, never from the area or the one-line quote. */
type PersonText = { readonly name: string; readonly roleJa: string; readonly introJa: string | null };

const DESCRIPTION_LIMIT = 110;

export function personTitle(person: PersonText): string {
  return person.roleJa ? `${person.name}（${person.roleJa}）` : person.name;
}

export function personDescription(person: PersonText): string {
  const intro = (person.introJa ?? "").replace(/\s+/g, " ").trim();
  if (intro) {
    const characters = [...intro];
    return characters.length > DESCRIPTION_LIMIT ? `${characters.slice(0, DESCRIPTION_LIMIT).join("")}…` : intro;
  }
  return person.roleJa ? `${person.roleJa}、${person.name}さん。` : `${person.name}さん。`;
}
