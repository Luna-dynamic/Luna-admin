export const documentCategories = ["Governance", "Legal", "Finance", "Operations", "Other"] as const;
export const maxDocumentBytes = 4 * 1024 * 1024;
export const maxDocumentTitle = 180;

export type CompanyDocument = {
  _id: string;
  title: string;
  category: typeof documentCategories[number];
  name: string;
  size: number;
  uploadedBy: string;
  uploadedAt: string;
  archived: boolean;
};
