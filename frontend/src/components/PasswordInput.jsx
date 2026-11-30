import { useState } from "react";

// Password field with an eye button to show or hide what is typed.
// Takes the same props as a normal <input>.
export default function PasswordInput(props) {
  const [visible, setVisible] = useState(false);
  const label = visible ? "Hide password" : "Show password";

  return (
    <div className="relative">
      <input {...props} className="input pr-11" type={visible ? "text" : "password"}
        autoCapitalize="none" spellCheck={false} />
      {/* type="button" so clicking the eye never submits the form */}
      <button type="button" onClick={() => setVisible(!visible)} aria-label={label} title={label}
        className="absolute inset-y-0 right-0 flex items-center rounded-lg px-3 text-slate-400 hover:text-slate-700">
        <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
          {/* slash across the eye while the password is showing */}
          {visible && <path d="M4 4l16 16" />}
        </svg>
      </button>
    </div>
  );
}
