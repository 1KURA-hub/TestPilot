import { useNavigate } from 'react-router-dom';
import { ActionButton, PageHeader } from '../components/ui';
import { HOME_PATH } from '../config/routes';

export function NotFoundPage() {
  const navigate = useNavigate();

  return (
    <PageHeader
      title="页面不存在"
      description="未找到对应的页面路由，链接可能已失效，或地址输入有误。"
      primaryAction={
        <ActionButton variant="primary" onClick={() => navigate(HOME_PATH)}>
          返回工作台
        </ActionButton>
      }
    />
  );
}
