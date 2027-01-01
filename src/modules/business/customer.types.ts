export interface Customer {
  customerId: number;
  ownerUserId: number | null;
  createByUserId: number;
  revision: number;
  ownerName?: string | null;
  deptName?: string | null;
  phoneEditable?: boolean;
  deptId: number;
  customerName: string;
  contactName: string | null;
  phone?: string | null;
  email: string | null;
  status: string;
  remark: string | null;
  createBy: string;
  createTime: Date | string;
  updateBy: string;
  updateTime: Date | string | null;
}

export interface CustomerQuery {
  ids?: number[] | undefined;
  pageNum?: number | undefined;
  pageSize?: number | undefined;
  orderByColumn?: string | undefined;
  isAsc?: "asc" | "desc" | "ascending" | "descending" | undefined;
  customerName?: string | undefined;
  contactName?: string | undefined;
  phone?: string | undefined;
  status?: string | undefined;
  beginTime?: Date | undefined;
  endTime?: Date | undefined;
}

export interface CustomerPage { rows: Customer[]; total: number; }
export interface CustomerDownload { guard: string; total: number; data: Buffer; fileName: string; contentType: string; }
