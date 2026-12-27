import { inTerm, type Position } from "./organization";

const hrDepartments = new Set([
  "hr", "human resources (hr)", "hr (human resources)", "hr & people", "hr and people", "human resources", "human resource", "human capital",
  "people & culture", "people and culture", "people operations", "people team",
  "human resources & administration", "human resources and administration", "hr & admin", "hr and admin",
]);

export function isPeopleOfficer(position: Position) {
  const department = position.department.toLowerCase().replaceAll(".", "").trim().replace(/\s+/g, " ");
  return position.rank >= 2 && position.rank <= 7 && inTerm(position) && hrDepartments.has(department);
}

export type Personnel = {
  holder: string;
  revision: number;
  officer?: string;
  officerHolder?: string;
  location?: string;
  extension?: string;
  proposal?: { location: string; extension: string; by: string; at: string };
};

export type DirectoryPerson = {
  id: string;
  name: string;
  email: string;
  pfNumber?: string;
  photo: boolean;
  status: string;
  roles: { title: string; department: string; supervisor: string; status: string }[];
  record?: Personnel;
};

export type ChartPosition = Pick<Position, "id" | "rank" | "holder" | "department" | "title" | "parent" | "starts" | "ends" | "projectRole">;

export type Directory = {
  people: DirectoryPerson[];
  officers: { id: string; name: string; title: string }[];
  actor: string;
  holder: string;
  leader: boolean;
  positions: ChartPosition[];
};
