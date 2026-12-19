from fastapi import HTTPException, status


class AppError(HTTPException):
    code = "error"
    status_code = status.HTTP_400_BAD_REQUEST

    def __init__(self, detail: str = "") -> None:
        super().__init__(status_code=self.status_code, detail={"code": self.code, "message": detail})


class NotFound(AppError):
    code = "not_found"
    status_code = status.HTTP_404_NOT_FOUND

    def __init__(self, what: str = "Resource") -> None:
        super().__init__(f"{what} not found")


class Forbidden(AppError):
    code = "forbidden"
    status_code = status.HTTP_403_FORBIDDEN


class Unauthorized(AppError):
    code = "unauthorized"
    status_code = status.HTTP_401_UNAUTHORIZED


class TwoFactorRequired(AppError):
    """Right password, the account has two-step sign-in: ask for the 6-digit code and send it again as `otp`."""

    code = "two_factor_required"
    status_code = status.HTTP_401_UNAUTHORIZED


class Conflict(AppError):
    code = "conflict"
    status_code = status.HTTP_409_CONFLICT


class BadRequest(AppError):
    code = "bad_request"


class PaymentRequired(AppError):
    code = "insufficient_credits"
    status_code = status.HTTP_402_PAYMENT_REQUIRED


class LimitExceeded(AppError):
    code = "plan_limit"
    status_code = status.HTTP_403_FORBIDDEN


class TooManyRequests(AppError):
    code = "rate_limited"
    status_code = status.HTTP_429_TOO_MANY_REQUESTS


class UpstreamError(AppError):
    code = "upstream_error"
    status_code = status.HTTP_502_BAD_GATEWAY
