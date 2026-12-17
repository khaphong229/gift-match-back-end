import { fakeHttpResult, ReminderTestApp } from './reminder-test-app';

/**
 * Giả lập user-service (3 người dùng: 1, 5, 42) và billing-service (user 1 đã điểm danh).
 * Mọi service khác trả lỗi để kiểm tra luồng dự phòng.
 */
export function mockUserDirectoryAndBilling(app: ReminderTestApp): void {
  app.http.mockImplementation((options: { url: string }) => {
    if (options.url.includes('/internal/users/notification-targets')) {
      return Promise.resolve(
        fakeHttpResult({
          items: [
            { id: 1, email: 'tu.user@giftmatch.vn' },
            { id: 5, email: 'tranghz2003@gmail.com' },
            { id: 42, email: 'new.user@giftmatch.vn' },
          ],
          hasNextPage: false,
        }),
      );
    }
    if (options.url.includes('/wallet/checkin/today-status')) {
      return Promise.resolve(fakeHttpResult({ checkedInUserIds: [1] }));
    }
    return Promise.reject(new Error('service down'));
  });
}
