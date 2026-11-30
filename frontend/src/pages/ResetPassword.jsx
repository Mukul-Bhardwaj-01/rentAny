import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import api, { getErrorMessage, getFieldErrors } from "../api/axios.js";
import { useAuth } from "../context/AuthContext.jsx";
import FieldError from "../components/FieldError.jsx";
import PasswordInput from "../components/PasswordInput.jsx";

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const { logout } = useAuth();

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setFieldErrors({});
    if (password !== confirm) {
      setFieldErrors({ confirm: "The passwords don't match" });
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.post("/auth/reset-password", { token, password });
      logout();
      setDone(res.data.message);
    } catch (err) {
      setError(getErrorMessage(err, "Could not change the password"));
      setFieldErrors(getFieldErrors(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="card mx-4 my-10 p-6 sm:mx-auto sm:my-16 sm:max-w-md sm:p-8">
      <h2 className="page-title">Choose a new password</h2>
      {error && <p className="alert-error mt-4">{error}</p>}
      {done ? (
        <p className="alert-success mt-4" role="status">{done}</p>
      ) : !token ? (
        <p className="alert-error mt-4">This reset link is incomplete. Request a new one.</p>
      ) : (
        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-3">
          <PasswordInput placeholder="New password (at least 8 characters)" required minLength={8}
            autoComplete="new-password" aria-label="New password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <FieldError message={fieldErrors.password} />
          <PasswordInput placeholder="Repeat the new password" required
            autoComplete="new-password" aria-label="Repeat the new password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          <FieldError message={fieldErrors.confirm} />
          <button className="btn-primary w-full py-2.5" disabled={submitting}>
            {submitting ? "Saving..." : "Change password"}
          </button>
        </form>
      )}
      <p className="mt-6 flex justify-center gap-4 text-sm">
        <Link to="/login" className="link">Log in</Link>
        {!done && <Link to="/forgot-password" className="link">Request a new link</Link>}
      </p>
    </div>
  );
}
