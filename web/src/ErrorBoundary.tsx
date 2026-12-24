import { Component, type ReactNode } from "react";

/** Shows `fallback` if something inside breaks, so the rest of the page keeps working. Give it a key to try again. */
export class ErrorBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  override render() {
    return this.state.broken ? this.props.fallback : this.props.children;
  }
}
