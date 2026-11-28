<?php

namespace Drupal\stroykroy_shop\Form;

use Drupal\Core\Form\FormBase;
use Drupal\Core\Form\FormStateInterface;

/**
 * Страница «Пересобрать файлы заказа»: по номеру заказа заново построить PDF/DXF.
 *
 * Нужна после обновления движка лекал (файлы у уже оплаченных заказов остаются старыми)
 * и когда при оплате сборка не удалась. То же самое умеет /stroykroy/rebuild/НОМЕР,
 * но там номер надо помнить и вписывать в адресную строку.
 */
class RebuildFilesForm extends FormBase {

  public function getFormId(): string {
    return 'stroykroy_shop_rebuild_files';
  }

  public function buildForm(array $form, FormStateInterface $form_state): array {
    $form['intro'] = [
      '#markup' => '<p>Заново построить файлы (PDF A4/A3/A0, PDF в натуральную величину, DXF, спецификацию) '
        . 'для оплаченного заказа — например, после обновления движка лекал или если при оплате сборка не удалась. '
        . 'Старые файлы заменяются. Список заказов, у которых файлов нет: '
        . '<a href="' . $this->linkUrl('stroykroy_shop.files_report') . '">Заказы без файлов лекал</a>.</p>',
    ];
    $form['number'] = [
      '#type' => 'textfield',
      '#title' => 'Номер заказа или его ID',
      '#description' => 'Например 12 или 2026-0012. Номер виден в списке заказов: /admin/commerce/orders.',
      '#required' => TRUE,
      '#size' => 24,
      '#attributes' => ['autocomplete' => 'off'],
    ];
    $form['actions'] = ['#type' => 'actions'];
    $form['actions']['submit'] = [
      '#type' => 'submit',
      '#value' => 'Пересобрать файлы',
      '#button_type' => 'primary',
    ];
    return $form;
  }

  public function submitForm(array &$form, FormStateInterface $form_state): void {
    $raw = trim((string) $form_state->getValue('number'));
    $number = trim(str_replace(['№', '#'], '', $raw));
    $storage = \Drupal::entityTypeManager()->getStorage('commerce_order');

    // сначала по номеру заказа (он может быть «2026-0012»), потом по ID
    $order = NULL;
    $ids = $storage->getQuery()
      ->accessCheck(FALSE)
      ->condition('order_number', $number)
      ->range(0, 1)
      ->execute();
    if ($ids) {
      $order = $storage->load(reset($ids));
    }
    if (!$order && ctype_digit($number)) {
      $order = $storage->load((int) $number);
    }
    if (!$order) {
      $this->messenger()->addError($this->t('Заказ «@n» не найден — проверьте номер в списке заказов.', ['@n' => $raw]));
      return;
    }

    $ok = \Drupal::service('stroykroy_shop.order_files')->generate($order);
    if ($ok) {
      $this->messenger()->addStatus($this->t('Файлы заказа № @n построены заново.', ['@n' => (string) ($order->getOrderNumber() ?: $order->id())]));
    }
    else {
      $this->messenger()->addError($this->t('Не всё построилось: смотрите журнал ошибок (/var/lib/stroykroy/errors.log) и письмо с ошибкой.', []));
    }
    $form_state->setRedirect('stroykroy_shop.order_files', ['commerce_order' => $order->id()]);
  }

  /** Ссылка по имени маршрута — без Url::fromRoute в разметке, чтобы страница не падала при смене маршрутов. */
  private function linkUrl(string $route): string {
    try {
      return \Drupal\Core\Url::fromRoute($route)->toString();
    }
    catch (\Throwable $e) {
      return '/admin/config';
    }
  }

}
