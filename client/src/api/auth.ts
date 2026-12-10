import apiClient from '../lib/axios';

export interface User {
  id: string;
  fullName: string;
  email: string;
  roleId: string;
  role?: string;
  permissions: string[];
  phone?: string;
  avatar?: string;
  status?: string;
  createdAt?: string;
}

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface LoginPhoneCredentials {
  phone: string;
  verificationToken: string;
}

export interface CandidateAccount {
  id: string;
  fullName: string;
  email: string | null;
  maskedEmail?: string;
  createdAt?: string;
}

export interface LoginPhoneResponse {
  multipleAccounts?: boolean;
  selectionToken?: string;
  accounts?: CandidateAccount[];
  user?: User;
}

export interface SelectPhoneAccountCredentials {
  selectionToken: string;
  userId: string;
}

export interface AuthResponse {
  user: User;
  accessToken?: string;
}

export interface RegisterCredentials {
  fullName: string;
  password: string;
  email?: string;
  phone?: string;
  verificationToken?: string;
}

export interface ChangePasswordData {
  currentPassword: string;
  newPassword: string;
  confirmPassword?: string;
}

export interface ResetPasswordPhoneVerifyData {
  phone: string;
  verificationToken: string;
}

export interface ResetPasswordPhoneVerifyResponse {
  multipleAccounts: boolean;
  resetToken: string;
  accounts?: CandidateAccount[];
  user?: CandidateAccount;
}

export interface AdminCandidateAccount {
  id: string;
  fullName: string;
  maskedEmail: string;
  roleName?: string;
  createdAt?: string;
}

export interface AdminResetPasswordVerifyData {
  phone: string;
  verificationToken: string;
  email?: string;
}

export interface AdminResetPasswordVerifyResponse {
  multipleAccounts: boolean;
  resetToken: string;
  accounts?: AdminCandidateAccount[];
  user?: AdminCandidateAccount;
}

export interface AdminResetPasswordConfirmData {
  resetToken: string;
  userId: string;
  newPassword: string;
}

export const authApi = {
  register: async (credentials: RegisterCredentials): Promise<User> => {
    const response = await apiClient.post<{ data: AuthResponse }>('/auth/register', credentials);
    return response.data.data.user;
  },
  login: async (credentials: LoginCredentials): Promise<User & { accessToken?: string }> => {
    // The backend login endpoint returns: { status: 'success', data: { user: {...}, accessToken: '...' }, message: '...' }
    const response = await apiClient.post<{ data: AuthResponse }>('/auth/login', credentials);
    return {
      ...response.data.data.user,
      accessToken: response.data.data.accessToken,
    };
  },
  loginWithPhone: async (credentials: LoginPhoneCredentials): Promise<LoginPhoneResponse> => {
    const response = await apiClient.post<{ data: LoginPhoneResponse }>('/auth/login-phone', credentials);
    return response.data.data;
  },
  selectPhoneAccount: async (credentials: SelectPhoneAccountCredentials): Promise<User> => {
    const response = await apiClient.post<{ data: AuthResponse }>('/auth/login-phone-select', credentials);
    return response.data.data.user;
  },

  logout: async (): Promise<void> => {
    await apiClient.post('/auth/logout');
  },

  getMe: async (): Promise<User> => {
    const response = await apiClient.get<{ data: AuthResponse }>('/auth/me');
    return response.data.data.user;
  },

  verifyAdminForgotPasswordOtp: async (
    data: AdminResetPasswordVerifyData
  ): Promise<AdminResetPasswordVerifyResponse> => {
    const response = await apiClient.post<{ data: AdminResetPasswordVerifyResponse }>(
      '/auth/admin/forgot-password/verify-otp',
      data
    );
    return response.data.data;
  },

  confirmAdminForgotPassword: async (
    data: AdminResetPasswordConfirmData
  ): Promise<{ message: string }> => {
    const response = await apiClient.post<{ message: string }>(
      '/auth/admin/forgot-password/confirm',
      data
    );
    return response.data;
  },

  changePassword: async (data: ChangePasswordData): Promise<{ message: string }> => {
    const response = await apiClient.post<{ message: string }>('/auth/change-password', data);
    return response.data;
  },
};

