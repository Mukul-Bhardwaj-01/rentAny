import { useState } from "react";
import { Link } from "react-router-dom";
import api, { getErrorMessage, getFieldErrors } from "../api/axios.js";
import FieldError from "../components/FieldError.jsx";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setFieldErrors({});
    setSubmitting(true);
    try {
      const res = await api.post("/auth/forgot-password", { email });
      setMessage(res.data.message);
    } catch (err) {
      setError(getErrorMessage(err, "Could not send the reset link"));
      setFieldErrors(getFieldErrors(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="card mx-4 my-10 p-6 sm:mx-auto sm:my-16 sm:max-w-md sm:p-8">
      <h2 className="page-title">Forgot password</h2>
      <p className="mt-1 mb-6 text-sm text-slate-500">We'll email you a link to choose a new one.</p>
      {error && <p className="alert-error mb-4">{error}</p>}
      {message ? (
        <p className="alert-success" role="status">{message}</p>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <input className="input" placeholder="Email" type="email" required maxLength={254} aria-label="Email"
            value={email} onChange={(e) => setEmail(e.target.value)} />
          <FieldError message={fieldErrors.email} />
          <button className="btn-primary w-full py-2.5" disabled={submitting}>
            {submitting ? "Sending..." : "Send reset link"}
          </button>
        </form>
      )}
      <p className="mt-6 text-center text-sm text-slate-600">
        <Link to="/login" className="link">Back to login</Link>
      </p>
    </div>
  );
}
