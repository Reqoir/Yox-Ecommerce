/**
 * @file admin-reset-password.dto.ts
 * @layer Application › DTOs
 *
 * DTOs for Administrator & Staff mobile OTP password recovery.
 */

export interface AdminResetPasswordVerifyRequestDTO {
  phone: string;
  verificationToken: string;
  email?: string;
}

export interface AdminCandidateAccountInfo {
  id: string;
  fullName: string;
  maskedEmail: string;
  roleName?: string;
  createdAt?: Date;
}

export interface AdminResetPasswordVerifyResponseDTO {
  multipleAccounts: boolean;
  resetToken: string;
  accounts?: AdminCandidateAccountInfo[];
  user?: AdminCandidateAccountInfo;
}

export interface AdminResetPasswordConfirmRequestDTO {
  resetToken: string;
  userId: string;
  newPassword: string;
}

export interface AdminResetPasswordResponseDTO {
  message: string;
}
