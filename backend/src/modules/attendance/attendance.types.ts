export interface RequestWithTimezone {
  user: { id: string; role: string };
  timezone: string;
}

/** The day a leave decision rewrote, whose food allowance must follow the new attendance row. */
export interface LeaveDecisionFoodSync {
  userId: string;
  attendanceDate: Date | string;
  actionBy: string;
}
