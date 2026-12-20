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
