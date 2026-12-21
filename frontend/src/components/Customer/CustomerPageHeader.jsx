import './CustomerPageHeader.css';

export default function CustomerPageHeader({
  icon: Icon,
  title,
  description,
  action,
  className = "",
}) {
  return (
    <header
      className={`customer-page-header ${className}`}
    >
      <div className="customer-page-header__heading">
        {Icon && (
          <div className="customer-page-header__icon">
            <Icon aria-hidden="true" className="h-6 w-6" />
          </div>
        )}

        <div className="min-w-0">
          <h1 className="customer-page-header__title">
            {title}
          </h1>
          {description && (
            <p className="customer-page-header__description">
              {description}
            </p>
          )}
        </div>
      </div>

      {action && <div className="customer-page-header__actions">{action}</div>}
    </header>
  );
}
