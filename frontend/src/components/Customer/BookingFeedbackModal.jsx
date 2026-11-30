import { motion, useReducedMotion } from "framer-motion";
import { Star, X, CarFront, Users, CreditCard, Smartphone, Ellipsis, ShieldCheck } from "lucide-react";
import { useLanguage } from "../../i18n/hooks/useLanguage";
import "./BookingFeedbackModal.css";
import { useEffect, useRef, useState } from "react";
import { useSocket } from "../../hooks/useSocket";
import {
  getBookingFeedback,
  submitBookingFeedback,
} from "../../services/feedbackService";

const categories = { parking: CarFront, staff: Users, payment: CreditCard, app: Smartphone, other: Ellipsis };

export default function BookingFeedbackModal({
  booking,
  onClose,
  onSubmitted,
  refreshKey,
}) {
  const socket = useSocket();
  const { t, language } = useLanguage();
  const copy = (key, options) => t(`bookingFeedback.${key}`, options);
  const reducedMotion = useReducedMotion();
  const [hover, setHover] = useState(0);
  const [closing, setClosing] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const dragging = useRef(false);
  const touchSelection = useRef(false);
  const [feedback, setFeedback] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [selected, setSelected] = useState([]);
  const dialog = useRef(null);
  const savingRef = useRef(false);
  const loadedRef = useRef(false);
  const requestRef = useRef(0);
  const close = () => { if (!savingRef.current) setClosing(true); };
  useEffect(() => {
    const previous = document.activeElement;
    const node = dialog.current;
    node.showModal();
    return () => {
      node.close();
      previous?.focus?.();
    };
  }, []);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      if (savingRef.current) return;
      const request = ++requestRef.current;
      const res = await getBookingFeedback(booking._id);
      if (!active || request !== requestRef.current) return;
      if (res.ok) {
        loadedRef.current = true;
        setFeedback(res.data.data);
        setLoadFailed(false);
      } else {
        if (!loadedRef.current) setLoadFailed(true);
        setError(res.data?.message || t("bookingFeedback.loadError"));
      }
      setLoading(false);
    };
    const onNotification = (notification) => {
      if (
        notification?.metadata?.eventType === "BOOKING_FEEDBACK_REPLIED" &&
        String(notification.metadata.bookingId) === String(booking._id)
      )
        refresh();
    };
    refresh();
    window.addEventListener("focus", refresh);
    socket?.on("notification:new", onNotification);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      socket?.off("notification:new", onNotification);
    };
  }, [booking._id, socket, refreshKey, t]);
  const submit = async (event) => {
    event.preventDefault();
    if (savingRef.current) return;
    if (!rating) {
      setError(copy("ratingRequired"));
      return;
    }
    setSaving(true);
    savingRef.current = true;
    requestRef.current++;
    setError("");
    const res = await submitBookingFeedback(booking._id, {
      rating,
      comment: comment.trim(),
      categories: selected,
    });
    if (res.ok) {
      setSubmitted(true);
      setFeedback(res.data.data);
      onSubmitted?.();
    } else if (res.status === 409) {
      const latest = await getBookingFeedback(booking._id);
      if (latest.ok && latest.data.data) {
        setFeedback(latest.data.data);
        onSubmitted?.();
      } else
        setError(
          res.data?.message ||
            copy("alreadyReviewed"),
        );
    } else
      setError(
        res.data?.message ||
          copy("sendError"),
      );
    setSaving(false);
    savingRef.current = false;
  };
  const shownRating = hover || rating;
  const dragRating = (event) => {
    if (savingRef.current || closing) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    setRating(Math.max(1, Math.min(5, Math.floor((event.clientX - bounds.left) / bounds.width * 5) + 1)));
  };
  return (
    <motion.dialog ref={dialog} aria-labelledby="feedback-title" className="valo-feedback"
      initial={{ opacity: 0, y: reducedMotion ? 0 : 16, scale: reducedMotion ? 1 : 0.97 }}
      animate={{ opacity: closing ? 0 : 1, y: closing && !reducedMotion ? 10 : 0, scale: closing && !reducedMotion ? 0.98 : 1 }}
      transition={{ duration: reducedMotion ? 0 : 0.2 }}
      onAnimationComplete={() => { if (closing) onClose(); }}
      onCancel={(event) => { event.preventDefault(); close(); }}>
      <header className="vf-header">
        <div><span className="vf-eyebrow">VALO &middot; {copy("eyebrow")}</span>
          <h2 id="feedback-title">{copy("title")}</h2>
          <p className="vf-reference">{copy("booking")} {booking._id}</p>
        </div>
        <button type="button" className="vf-close" disabled={saving || closing} onClick={close} aria-label={copy("close")}><X size={19} /></button>
      </header>
      {error && <p role="alert" className="vf-error">{error}</p>}
      {loading ? <p role="status">{copy("loading")}</p> : feedback ? (
        <div className="vf-review">
          {submitted && <div className="vf-success" role="status">
            <svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="21" /><motion.path d="m14 24 7 7 13-14" initial={{ pathLength: reducedMotion ? 1 : 0 }} animate={{ pathLength: 1 }} transition={{ duration: reducedMotion ? 0 : 0.5, delay: reducedMotion ? 0 : 0.15 }} /></svg>
            <h3>{copy("success")}</h3><p>{copy("successDetail")}</p>
          </div>}
          <div className="vf-review-stars" aria-label={copy("stars", { count: feedback.rating })}>{[1,2,3,4,5].map(value => <Star key={value} size={25} aria-hidden="true" fill={value <= feedback.rating ? "currentColor" : "none"} />)}</div>
          <p className="vf-comment">{feedback.comment || copy("noComment")}</p>
          <p className="vf-muted">{(feedback.categories || []).map(item => categories[item] ? copy(`topics.${item}`) : item).join(" \u00b7 ")}</p>
          <section className="vf-response"><h3>{copy("response")}</h3>{feedback.reply ? <><p className="vf-comment">{feedback.reply.content}</p><p className="vf-muted">{copy("updated")} {new Date(feedback.reply.updatedAt || feedback.reply.repliedAt).toLocaleString(language === "vi" ? "vi-VN" : "en-GB", { timeZone: "Asia/Ho_Chi_Minh" })}</p></> : <p className="vf-muted">{copy("awaiting")}</p>}</section>
        </div>
      ) : loadFailed ? null : booking.canSubmitFeedback ? (
        <form onSubmit={submit}>
          <fieldset disabled={saving || closing} className="vf-fields">
            <div className="vf-rating">
              <motion.svg key={shownRating} className="vf-face" viewBox="0 0 64 64" aria-hidden="true" initial={{ scale: reducedMotion ? 1 : 0.85 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 350, damping: 15 }}>
                <circle cx="32" cy="32" r="28" /><circle className="vf-eye" cx="22" cy="26" r="2.5" /><circle className="vf-eye" cx="42" cy="26" r="2.5" />
                <path d={shownRating === 0 || shownRating === 3 ? "M23 41 H41" : shownRating < 3 ? "M22 44 Q32 32 42 44" : shownRating === 4 ? "M21 37 Q32 50 43 37" : "M20 36 Q32 56 44 36 Z"} />
              </motion.svg>
              <h3 id="vf-rating-label">{copy("question")}</h3>
              <div className="vf-stars" role="radiogroup" aria-labelledby="vf-rating-label"
                onPointerLeave={() => setHover(0)}
                onClickCapture={event => { if (touchSelection.current && event.detail > 0) { event.preventDefault(); event.stopPropagation(); } touchSelection.current = false; }}
                onPointerDown={event => { if (event.pointerType === "mouse" || savingRef.current || closing) return; touchSelection.current = true; dragging.current = true; setHover(0); event.currentTarget.setPointerCapture(event.pointerId); dragRating(event); }}
                onPointerMove={event => { if (dragging.current) dragRating(event); }}
                onPointerUp={event => { if (dragging.current) { dragRating(event); dragging.current = false; event.currentTarget.releasePointerCapture(event.pointerId); } }}
                onPointerCancel={() => { dragging.current = false; touchSelection.current = false; setHover(0); }}>
                {[1,2,3,4,5].map(value => <label key={value} className="vf-star" onPointerEnter={event => { if (event.pointerType === "mouse") setHover(value); }}>
                  <input type="radio" name="rating" value={value} checked={rating === value} onChange={() => { setRating(value); setHover(0); }} aria-label={copy("stars", { count: value })} />
                  <motion.span animate={{ scale: !reducedMotion && value === shownRating ? 1.15 : 1 }} transition={{ type: "spring", stiffness: 450, damping: 12 }}><Star size={36} strokeWidth={1.5} fill={value <= shownRating ? "currentColor" : "none"} /></motion.span>
                </label>)}
              </div>
              <p className="vf-caption" aria-live="polite">{copy(`captions.${shownRating}`)}</p>
            </div>
            <fieldset className="vf-topics"><legend>{copy("topicsLabel")}</legend><div className="vf-chips">
              {Object.entries(categories).map(([value, Icon]) => <button key={value} type="button" aria-pressed={selected.includes(value)} onClick={() => setSelected(items => items.includes(value) ? items.filter(item => item !== value) : [...items, value])}><Icon size={15} aria-hidden="true" />{copy(`topics.${value}`)}</button>)}
            </div></fieldset>
            <div className="vf-textarea"><label htmlFor="vf-comment">{copy("comments")}</label><textarea id="vf-comment" value={comment} onChange={event => setComment(event.target.value)} maxLength={1000} rows={3} placeholder={copy("placeholder")} aria-describedby="vf-counter vf-privacy" /><span id="vf-counter" className={comment.length > 900 ? "vf-counter vf-counter-near" : "vf-counter"}>{comment.length}/1000</span></div>
            <p id="vf-privacy" className="vf-privacy"><ShieldCheck size={16} aria-hidden="true" /><span>{copy("privacy")}</span></p>
            <button type="submit" className="vf-submit">{saving ? copy("sending") : copy("send")}</button>
          </fieldset>
        </form>
      ) : <p className="vf-muted">{copy("ineligible")}</p>}
    </motion.dialog>
  );
}
