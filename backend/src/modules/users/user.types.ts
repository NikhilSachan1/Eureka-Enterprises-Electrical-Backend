import { EntityManager } from 'typeorm';

export interface UserMetrics {
  total: number;
  active: number;
  inactive: number;
  byEmployeeType: Record<string, number>;
  byDesignation: Record<string, number>;
  newJoinersLast30Days: number;
  byGender: Record<string, number>;
}

/** How an employee is made when it is not from the Add Employee form (e.g. a hired candidate). */
export interface CreateEmployeeOptions {
  /** Keep this password hash; no one-time password, welcome email or WhatsApp is sent. */
  passwordHash?: string;
  /** Files already stored, by the form field they stand for (profilePicture, aadharDoc...). */
  existingFileKeys?: Record<string, string>;
  /** Run inside this transaction instead of a new one. */
  entityManager?: EntityManager;
}

/** What the public ID card page shows. Details are null once the employee has left. */
export interface EmployeeIdCard {
  id: string;
  name: string;
  employeeCode: string | null;
  isActive: boolean;
  designation: string | null;
  dateOfJoining: string | null;
  hasPhoto: boolean;
}

/** The card itself, for a signed-in viewer. These extra fields must never reach the public page. */
export interface EmployeeIdCardDetails extends EmployeeIdCard {
  dateOfBirth: string | null;
  bloodGroup: string | null;
}

export interface EmployeeIdCardPhoto {
  content: Buffer;
  contentType: string;
}

/** How one time at the company ended: the resignation or termination, and its full and final. */
export interface EmploymentPeriodExit {
  resignationId: string;
  type: string;
  status: string;
  /** The day it was handed in, or the termination recorded. */
  on: string | null;
  settlement: { id: string; status: string; closedAt: Date | null } | null;
}

/** One time the employee worked here, the latest first. */
export interface EmploymentPeriod {
  joinedOn: string | null;
  /** The last working day; null while they still work here with no last day fixed. */
  leftOn: string | null;
  isCurrent: boolean;
  exit: EmploymentPeriodExit | null;
  /** Set on an earlier period: when they came back, and who brought them back. */
  rejoin: { on: string; at: Date; byName: string | null } | null;
}
