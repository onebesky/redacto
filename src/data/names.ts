/**
 * Common given names used by the `name` detector. Names that are also
 * everyday words or places (Will, May, Grace, Jordan, Austin …) are left out
 * on purpose: they cause more false positives than they catch.
 */
export const GIVEN_NAMES: ReadonlySet<string> = new Set(
  `Aaron Abigail Adam Adrian Ahmed Aidan Alan Albert Alejandro Alex Alexander Alexandra Alexis
  Alice Alicia Alison Allison Amanda Amber Amelia Amy Ana Andrea Andreas Andrew Angela Anita Ann
  Anna Anne Anthony Antonio Arthur Ashley Barbara Benjamin Bernard Beth Betty Beverly Brandon
  Brenda Brian Bruce Bryan Caleb Cameron Carl Carlos Carmen Carol Caroline Carolyn Catherine
  Charles Cheryl Chloe Chris Christina Christine Christopher Cindy Claire Connor Craig Cynthia
  Daniel Daniela Danielle David Deborah Debra Denise Dennis Diana Diane Diego Dmitri Donald Donna
  Dorothy Douglas Dylan Edward Elena Elizabeth Ellen Emily Emma Eric Erik Ethan Eugene Eva Evelyn
  Fatima Fernando Fiona Frances Francesca Francisco Frank Gabriel Gary George Gerald Giovanni
  Gloria Gordon Gregory Hannah Harold Heather Helen Henry Howard Ian Isaac Isabel Isabella Ivan
  Jack Jacob Jacqueline James Jamie Jane Janet Janice Jason Javier Jean Jeffrey Jennifer Jeremy
  Jessica Joan Joe Johan John Jonathan Jorge Jose Joseph Joshua Juan Judith Judy Julia Julian
  Julie Justin Karen Karl Katherine Kathleen Kathryn Katie Keith Kelly Kenneth Kevin Kimberly
  Kyle Lars Laura Lauren Lawrence Leah Leonardo Linda Lisa Logan Louis Lucas Lucia Luis Luke
  Madeline Marco Margaret Maria Marie Marilyn Mario Mark Martha Martin Mary Matthew Megan Mehmet
  Melissa Michael Michelle Miguel Mohamed Mohammed Monica Muhammad Nancy Natalie Natasha Nathan
  Nicholas Nicole Noah Nora Oliver Olga Omar Oscar Pablo Pamela Patricia Patrick Paul Paula Pedro
  Peter Philip Priya Rachel Rafael Ralph Raymond Rebecca Ricardo Richard Robert Roberto Roger
  Ronald Ruth Ryan Samantha Samuel Sandra Sara Sarah Scott Sean Sebastian Sergio Sharon Shirley
  Sofia Sophia Sophie Stephanie Stephen Steven Susan Sven Teresa Theresa Thomas Timothy Tyler
  Vanessa Vincent Walter Wei William Yuki Yusuf Zachary Zoe`.split(/\s+/),
);

/** Capitalised words that end a name rather than belong to it. */
export const NAME_STOP_WORDS: ReadonlySet<string> = new Set(
  `A An And Are As At But By For From Has Have He Her His I In Is It Of On Or She That The Their
  They This To Was We Were Will With You Said Says Told Asked Wrote Called Email Phone Street
  Road Avenue Lane Drive Inc Ltd Llc Corp Company University College School Hospital Bank Group
  Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June
  July August September October November December Yesterday Today Tomorrow`.split(/\s+/),
);

/** Given names for generated fakes. Kept separate so fakes never look like a lookup. */
export const FAKE_GIVEN_NAMES: readonly string[] =
  `Olivia Liam Emma Noah Ava Ethan Mia Lucas Isla Mason Zoe Logan Nora Caleb Ruby Owen Clara Felix
  Hazel Jasper Ivy Miles Stella Theo Luna Silas Maya Ezra Elena Hugo Alice Leo Freya Oscar Iris
  Arthur Naomi Julian Vera Simon Lydia Marcus Thea Victor Esme Nolan Ada Rhys Cora Dean Mabel
  Elliot June Reid Nina Tobias Sadie Emmett Wren Desmond Lena Gideon Tessa Malcolm`.split(/\s+/);

export const FAKE_FAMILY_NAMES: readonly string[] =
  `Bennett Carter Hayes Morgan Sullivan Brooks Foster Reed Parker Ellis Hughes Porter Watts Marsh
  Barrett Lowe Vaughn Holt Finch Sawyer Whitaker Dalton Mercer Ashby Calloway Prescott Thorne
  Langley Hartwell Winslow Sterling Ramsey Kessler Aldridge Fairbanks Montrose Nakamura Lindqvist
  Okafor Castellano Brennan Delacroix Halloran Ibarra Jovanovic Kowalski Laurent Moretti Novak
  Oyelaran Petrov Quintero Rasmussen Santoro Takahashi Underhill Varga Wexler Yamada Zielinski
  Abernathy Blackwood Cromwell Davenport`.split(/\s+/);

const IS_INITIAL = /^\p{Lu}\.$/u;

/** Whether one word of a person's name is distinctive enough to redact on its own. */
export function isNamePart(part: string): boolean {
  return (
    part.length >= 2 &&
    /^\p{Lu}/u.test(part) &&
    !IS_INITIAL.test(part) &&
    !NAME_STOP_WORDS.has(part)
  );
}
