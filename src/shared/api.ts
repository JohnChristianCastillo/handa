// Response and request shapes shared by the Worker and the client.

export interface ApiError {
  error: string;
}

export interface HealthResponse {
  ok: true;
}

export interface AdminMeResponse {
  email: string;
}
