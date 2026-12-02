import { publicationPageViewRequest, type PublicationProductContext } from "@/lib/experience/publication-http";

/** The page a traveller sees, for the host's editor (#840): read only. */
export const GET = (request: Request, context: PublicationProductContext) => publicationPageViewRequest(request, context);
