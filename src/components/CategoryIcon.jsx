export function CategoryIcon({ id, className = "" }) {
  const props = {
    className,
    width: 24,
    height: 24,
    viewBox: "0 0 24 24",
    fill: "none",
    "aria-hidden": "true",
  };

  switch (id) {
    case "characters":
      return (
        <svg {...props}>
          <circle cx="12" cy="8.2" r="3.8" fill="currentColor" />
          <path
            d="M4.8 19.6C5.6 15.8 8.5 14 12 14C15.5 14 18.4 15.8 19.2 19.6"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </svg>
      );

    case "objects":
      return (
        <svg {...props}>
          <path
            d="M12 3L20 7.4V16.6L12 21L4 16.6V7.4L12 3Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path
            d="M4 7.5L12 12L20 7.5M12 12V21"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "animals":
      return (
        <svg {...props}>
          <circle cx="6.5" cy="9.2" r="1.8" fill="currentColor" />
          <circle cx="10" cy="6.2" r="1.8" fill="currentColor" />
          <circle cx="14" cy="6.2" r="1.8" fill="currentColor" />
          <circle cx="17.5" cy="9.2" r="1.8" fill="currentColor" />
          <path
            d="M12 11.2C9.2 11.2 7.2 13.7 7.6 16.4C7.9 18.2 9.4 19 12 19C14.6 19 16.1 18.2 16.4 16.4C16.8 13.7 14.8 11.2 12 11.2Z"
            fill="currentColor"
          />
        </svg>
      );

    case "places":
      return (
        <svg {...props}>
          <path
            d="M12 21C12 21 18.5 14.9 18.5 9.8C18.5 6.2 15.6 3.5 12 3.5C8.4 3.5 5.5 6.2 5.5 9.8C5.5 14.9 12 21 12 21Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="9.8" r="2.4" fill="currentColor" />
        </svg>
      );

    case "movies":
      return (
        <svg {...props}>
          <rect
            x="3.5"
            y="6.5"
            width="17"
            height="13"
            rx="2.6"
            stroke="currentColor"
            strokeWidth="2"
          />
          <path
            d="M4 10.5H20M8 6.5L10.5 10.5M14 6.5L16.5 10.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path d="M10.5 13.2L14.5 15.2L10.5 17.2V13.2Z" fill="currentColor" />
        </svg>
      );

    case "brands":
      return (
        <svg {...props}>
          <path
            d="M4.5 11.8V5.8C4.5 5.1 5.1 4.5 5.8 4.5H11.8L19.4 12.1C20 12.7 20 13.7 19.4 14.3L14.3 19.4C13.7 20 12.7 20 12.1 19.4L4.5 11.8Z"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <circle cx="8.7" cy="8.7" r="1.4" fill="currentColor" />
        </svg>
      );

    case "food":
      return (
        <svg {...props}>
          <path
            d="M7 4V10.2C7 11.5 8 12.5 9.2 12.5V20M9.2 4V9M11.4 4V10.2C11.4 11.5 10.4 12.5 9.2 12.5"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M16.8 4V20M16.8 4C18.7 5.5 19.2 8.2 19.2 11.5H16.8"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case "anything":
    default:
      return (
        <svg {...props}>
          <path
            d="M12 3.5L13.9 9.1L19.5 11L13.9 12.9L12 18.5L10.1 12.9L4.5 11L10.1 9.1L12 3.5Z"
            fill="currentColor"
          />
          <circle cx="18.2" cy="5.5" r="1.3" fill="currentColor" />
          <circle cx="5.8" cy="17.6" r="1.1" fill="currentColor" />
        </svg>
      );
  }
}
